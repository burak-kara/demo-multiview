/**
 * Copyright 2026 The MOQtail Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/// <reference lib="webworker" />
import { MOQtailClient } from 'moqtail/client'
import { logger } from 'moqtail/util'
import { StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import { PublishConnection } from './connection'
import { StreamPipeline } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'

const LOG = 'publisher/worker'

type StartMessage = Extract<ToWorker, { type: 'start' }>

/** A stream from its `start` until it stops or fails; `pipeline` is set once it is live. */
interface Stream {
  pipeline?: StreamPipeline
  /** A `stop` came while the stream was starting: it stops once its start has settled. */
  stopRequested: boolean
}

const streams = new Map<number, Stream>()

/** Posts to the page. A stopped or failed stream is gone, so a later `stop` for it posts nothing. */
function post(message: FromWorker): void {
  if (message.type === 'stopped' || message.type === 'failed') end(message.id)
  self.postMessage(message)
}

/**
 * Forgets a stream and releases its hold on the connection once its withdrawal has settled; the
 * last stream to end closes the connection, so the next start connects to the relay it names.
 */
function end(id: number): void {
  const pipeline = streams.get(id)?.pipeline
  streams.delete(id)
  if (pipeline === undefined) connection.release(id)
  else {
    // A live stream that failed: it withdraws after `failed` is posted
    const release = () => connection.release(id)
    pipeline.stop().then(release, release)
  }
}

const connection = new PublishConnection(
  (url) => new MOQtailClient({ url, enableDatagrams: false }),
  (message) => {
    // The session is gone: nothing can be withdrawn, and the relay ends the namespaces itself.
    // A stream still starting finds itself dropped and posts nothing.
    streams.forEach((stream) => stream.pipeline?.abandon())
    streams.clear()
    post({ type: 'connection-lost', message })
  },
)

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data
  if (message.type === 'start') void start(message)
  else void stop(message.id)
}

async function start(m: StartMessage): Promise<void> {
  if (streams.has(m.id)) {
    logger.warn(LOG, 'start for a stream that exists:', m.id)
    void release(m.frames)
    return
  }
  const stream: Stream = { stopRequested: false }
  streams.set(m.id, stream)
  const dropped = () => streams.get(m.id) !== stream

  let broadcast: StreamBroadcast | undefined
  try {
    const client = await connection.client(m.relayUrl, m.id)
    if (!dropped() && !stream.stopRequested) {
      broadcast = new StreamBroadcast(client, m.namespace, m.label, LADDERS[m.kind])
      await broadcast.start()
    }
  } catch (e) {
    void release(m.frames)
    if (dropped()) return broadcast?.abandon()
    // Announced before the failure: withdraw it, so viewers see the stream end
    const announced = broadcast?.announced === true
    if (broadcast?.announced) await withdraw(m.label, broadcast)
    post({ type: 'failed', id: m.id, message: describe(e), announced })
    return
  }

  if (dropped()) {
    void release(m.frames)
    return broadcast?.abandon()
  }
  if (stream.stopRequested || broadcast === undefined) {
    streams.delete(m.id)
    void release(m.frames)
    return finish(m.id, broadcast?.stop() ?? Promise.resolve())
  }

  try {
    stream.pipeline = new StreamPipeline(
      { id: m.id, label: m.label, index: m.index, kind: m.kind, ...(m.frames && { frames: m.frames }) },
      broadcast,
      post,
    )
  } catch (e) {
    streams.delete(m.id)
    void release(m.frames)
    await withdraw(m.label, broadcast)
    post({ type: 'failed', id: m.id, message: describe(e), announced: true })
    return
  }
  // `live` goes first: a failure on the first tick then follows it
  post({ type: 'live', id: m.id })
  stream.pipeline.start()
}

async function stop(id: number): Promise<void> {
  const stream = streams.get(id)
  if (stream === undefined) return
  if (stream.pipeline === undefined) {
    stream.stopRequested = true
    return
  }
  streams.delete(id)
  await finish(id, stream.pipeline.stop())
}

/** Posts `stopped` once the stream is withdrawn, or `failed` when the withdrawal failed. */
async function finish(id: number, stopping: Promise<void>): Promise<void> {
  try {
    await stopping
    post({ type: 'stopped', id })
  } catch (e) {
    post({ type: 'failed', id, message: `stop: ${describe(e)}`, announced: true })
  }
}

/** Withdraws a broadcast after a failure; the failure is what gets reported. */
async function withdraw(label: string, broadcast: StreamBroadcast): Promise<void> {
  try {
    await broadcast.stop()
  } catch (e) {
    logger.error(LOG, label, 'withdraw failed:', e)
  }
}

/** Releases camera or screen frames that no pipeline reads: unread frames stall capture. */
async function release(frames: ReadableStream<VideoFrame> | undefined): Promise<void> {
  try {
    await frames?.cancel()
  } catch (e) {
    logger.warn(LOG, 'frames cancel:', e)
  }
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
