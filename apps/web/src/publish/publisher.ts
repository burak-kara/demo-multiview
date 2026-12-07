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

import { logger } from 'moqtail/util'
import { StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import { PublishConnection, type ConnectionClient } from './connection'
import { StreamPipeline } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'

const LOG = 'publisher/worker'

/**
 * The longest a start may take: connect, PUBLISH_NAMESPACE and the tracks' PUBLISH. MOQtail
 * bounds none of them, and a relay that never answers would leave the card starting.
 */
export const START_DEADLINE_MS = 10_000
const START_TIMEOUT = `The relay did not answer within ${START_DEADLINE_MS / 1000} s.`

type StartMessage = Extract<ToWorker, { type: 'start' }>

/** A stream from its `start` until it stops or fails; `pipeline` is set once it is live. */
interface Stream {
  pipeline?: StreamPipeline
  /** A `stop` came while the stream was starting: it stops once its start has settled. */
  stopRequested: boolean
}

/**
 * The publish worker's streams: it runs the page's `start` and `stop` messages over one
 * connection, and sends `post` the messages for the page.
 */
export class Publisher {
  readonly #streams = new Map<number, Stream>()
  readonly #connection: PublishConnection
  readonly #postToPage: (message: FromWorker) => void

  constructor(create: (url: string) => ConnectionClient, post: (message: FromWorker) => void) {
    this.#postToPage = post
    this.#connection = new PublishConnection(create, (message) => {
      // The session is gone: nothing can be withdrawn, and the relay ends the namespaces itself.
      // A stream still starting finds itself dropped and posts nothing.
      this.#streams.forEach((stream) => stream.pipeline?.abandon())
      this.#streams.clear()
      this.#post({ type: 'connection-lost', message })
    })
  }

  handle(message: ToWorker): void {
    if (message.type === 'start') void this.#start(message)
    else void this.#stop(message.id)
  }

  /** Posts to the page. A stopped or failed stream is gone, so a later `stop` for it posts nothing. */
  readonly #post = (message: FromWorker): void => {
    if (message.type === 'stopped' || message.type === 'failed') this.#end(message.id)
    this.#postToPage(message)
  }

  /**
   * Forgets a stream and releases its hold on the connection once its withdrawal has settled; the
   * last stream to end closes the connection, so the next start connects to the relay it names.
   */
  #end(id: number): void {
    const pipeline = this.#streams.get(id)?.pipeline
    this.#streams.delete(id)
    if (pipeline === undefined) this.#connection.release(id)
    else void this.#releaseWithdrawn(id, pipeline)
  }

  /** A live stream that failed withdraws after `failed` is posted, then releases its hold. */
  async #releaseWithdrawn(id: number, pipeline: StreamPipeline): Promise<void> {
    try {
      await pipeline.stop()
    } catch (e) {
      logger.warn(LOG, 'withdraw failed:', e)
    }
    this.#connection.release(id)
  }

  async #start(m: StartMessage): Promise<void> {
    if (this.#streams.has(m.id)) {
      logger.warn(LOG, 'start for a stream that exists:', m.id)
      void release(m.frames)
      return
    }
    const stream: Stream = { stopRequested: false }
    this.#streams.set(m.id, stream)
    const dropped = () => this.#streams.get(m.id) !== stream

    let broadcast: StreamBroadcast | undefined
    // On the deadline the stream fails and releases its hold, which closes a connection that no
    // other stream holds; its late results then find the stream dropped
    const deadline = setTimeout(() => {
      if (dropped()) return
      broadcast?.abandon()
      void release(m.frames)
      this.#post({ type: 'failed', id: m.id, message: START_TIMEOUT, announced: broadcast?.announceSent ?? false })
    }, START_DEADLINE_MS)
    try {
      const client = await this.#connection.client(m.relayUrl, m.id)
      if (!dropped() && !stream.stopRequested) {
        broadcast = new StreamBroadcast(client, m.namespace, m.label, LADDERS[m.kind])
        await broadcast.start()
      }
    } catch (e) {
      clearTimeout(deadline)
      void release(m.frames)
      if (dropped()) return broadcast?.abandon()
      // Announced before the failure: withdraw it, so viewers see the stream end
      const announced = broadcast?.announceSent === true
      if (broadcast?.announceSent) await withdraw(m.label, broadcast)
      this.#post({ type: 'failed', id: m.id, message: describe(e), announced })
      return
    }
    clearTimeout(deadline)

    if (dropped()) {
      void release(m.frames)
      return broadcast?.abandon()
    }
    if (stream.stopRequested || broadcast === undefined) {
      this.#streams.delete(m.id)
      void release(m.frames)
      return this.#finish(m.id, broadcast?.stop() ?? Promise.resolve())
    }

    try {
      stream.pipeline = new StreamPipeline(
        { id: m.id, label: m.label, index: m.index, kind: m.kind, ...(m.frames && { frames: m.frames }) },
        broadcast,
        this.#post,
      )
    } catch (e) {
      this.#streams.delete(m.id)
      void release(m.frames)
      await withdraw(m.label, broadcast)
      this.#post({ type: 'failed', id: m.id, message: describe(e), announced: true })
      return
    }
    // `live` goes first: a failure on the first tick then follows it
    this.#post({ type: 'live', id: m.id })
    stream.pipeline.start()
  }

  async #stop(id: number): Promise<void> {
    const stream = this.#streams.get(id)
    if (stream === undefined) return
    if (stream.pipeline === undefined) {
      stream.stopRequested = true
      return
    }
    this.#streams.delete(id)
    await this.#finish(id, stream.pipeline.stop())
  }

  /** Posts `stopped` once the stream is withdrawn, or `failed` when the withdrawal failed. */
  async #finish(id: number, stopping: Promise<void>): Promise<void> {
    try {
      await stopping
      this.#post({ type: 'stopped', id })
    } catch (e) {
      this.#post({ type: 'failed', id, message: `stop: ${describe(e)}`, announced: true })
    }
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
