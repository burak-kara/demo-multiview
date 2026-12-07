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
import { background } from '../shell/background'
import { errorMessage } from '../shell/errors'
import { StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import { PublishConnection, type ConnectionClient } from './connection'
import { StreamPipeline, type PipelineSpec } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'

const LOG = 'publisher/worker'

/**
 * The longest a start may take: connect, PUBLISH_NAMESPACE and the tracks' PUBLISH. MOQtail
 * bounds none of them, and a relay that never answers would leave the card starting.
 */
export const START_DEADLINE_MS = 10_000
const START_TIMEOUT = `The relay did not answer within ${START_DEADLINE_MS / 1000} s.`

type StartMessage = Extract<ToWorker, { type: 'start' }>

/** What the publisher uses of a live stream's pipeline. */
export type PipelineHandle = Pick<StreamPipeline, 'start' | 'stop' | 'abandon'>

/**
 * `connect` makes the client for a relay URL, and `post` sends a message to the page.
 * `createPipeline` makes a live stream's pipeline; it is a `StreamPipeline` when absent.
 */
export interface PublisherDeps {
  connect: (url: string) => ConnectionClient
  post: (message: FromWorker) => void
  createPipeline?: (
    spec: PipelineSpec,
    broadcast: StreamBroadcast,
    onFailed: (message: string) => void,
  ) => PipelineHandle
}

/**
 * A stream from its `start` until it ends. `hold` is its hold on the connection: a token of its
 * own, so that a late release cannot drop the hold of a new start with the same id.
 * While `starting`, `abort` cancels the start (on the deadline or a lost connection), and
 * `stopRequested` says that a `stop` came, which also aborts the start: it ends at once.
 */
type Stream =
  | { phase: 'starting'; hold: number; abort: AbortController; stopRequested: boolean; broadcast?: StreamBroadcast }
  | { phase: 'live'; hold: number; pipeline: PipelineHandle }
type Starting = Extract<Stream, { phase: 'starting' }>

/** How a stream ended, as the page hears it. */
type Outcome = { type: 'stopped' } | { type: 'cancelled' } | { type: 'failed'; message: string; announced: boolean }

/**
 * The publish worker's streams: it runs the page's `start` and `stop` messages over one
 * connection, and posts the messages for the page.
 */
export class Publisher {
  readonly #streams = new Map<number, Stream>()
  readonly #connection: PublishConnection
  readonly #post: (message: FromWorker) => void
  readonly #createPipeline: NonNullable<PublisherDeps['createPipeline']>
  #lastHold = 0

  constructor({ connect, post, createPipeline }: PublisherDeps) {
    this.#post = post
    this.#createPipeline =
      createPipeline ?? ((spec, broadcast, onFailed) => new StreamPipeline(spec, broadcast, post, onFailed))
    this.#connection = new PublishConnection(connect, (message) => {
      // The session is gone: nothing can be withdrawn. When the relay sees the session close, it
      // drops this session's announcements and sends NAMESPACE_DONE; it may still serve the cached
      // objects of its tracks (finding #34).
      // The streams are forgotten first, so a start that settles later finds itself dropped.
      const streams = [...this.#streams.values()]
      this.#streams.clear()
      for (const stream of streams) {
        if (stream.phase === 'live') stream.pipeline.abandon()
        else {
          // Before the abort: the start withdraws what it sent, and must not on a dead session
          stream.broadcast?.abandon()
          stream.abort.abort(new Error(`connection lost: ${message}`))
        }
      }
      this.#post({ type: 'connection-lost', message })
    })
  }

  handle(message: ToWorker): void {
    background(LOG, message.type === 'start' ? this.#start(message) : this.#stop(message.id))
  }

  /**
   * Forgets `stream`, posts how it ended, and releases its hold on the connection once
   * `withdrawal` has settled. The last hold closes the connection, so the next start connects to
   * the relay it names; a release before the withdrawal would close it under UNPUBLISH_NAMESPACE.
   */
  #end(id: number, stream: Stream, outcome: Outcome, withdrawal?: Promise<void>): void {
    if (this.#streams.get(id) === stream) this.#streams.delete(id)
    this.#post({ ...outcome, id })
    if (withdrawal === undefined) {
      this.#connection.release(stream.hold)
      return
    }
    background(
      LOG,
      withdrawal
        .catch((e: unknown) => logger.error(LOG, 'withdraw failed:', e))
        .finally(() => this.#connection.release(stream.hold)),
    )
  }

  /** Ends a stream that a `stop` asked for: `stopped` once it is withdrawn, else `failed`. */
  async #endStopped(id: number, stream: Stream, stopping: Promise<void>): Promise<void> {
    this.#streams.delete(id)
    try {
      await stopping
      this.#end(id, stream, { type: 'stopped' })
    } catch (e) {
      this.#end(id, stream, failed(`stop: ${errorMessage(e)}`, true))
    }
  }

  async #start(m: StartMessage): Promise<void> {
    if (this.#streams.has(m.id)) {
      logger.warn(LOG, 'start for a stream that exists:', m.id)
      release(m.frames)
      return
    }
    const stream: Starting = {
      phase: 'starting',
      hold: ++this.#lastHold,
      abort: new AbortController(),
      stopRequested: false,
    }
    this.#streams.set(m.id, stream)
    const dropped = () => this.#streams.get(m.id) !== stream
    const { signal } = stream.abort
    const aborted = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () =>
        reject(
          signal.reason instanceof Error
            ? signal.reason
            : new Error(errorMessage(signal.reason), { cause: signal.reason }),
        ),
      ),
    )
    // Only the races read it
    aborted.catch(() => undefined)
    // A start cancelled on the deadline or by a lost connection may never settle
    signal.addEventListener(
      'abort',
      () => {
        release(m.frames)
      },
      { once: true },
    )

    // A PUBLISH_NAMESPACE that was sent may have been seen, so the name stays burnt. The aborted
    // start withdraws whatever the relay answers later, while the session is up.
    const deadline = setTimeout(() => {
      // A lost connection has dropped it, and its start may never settle to clear this timer
      if (dropped()) return
      stream.abort.abort(new Error(START_TIMEOUT))
      this.#end(m.id, stream, failed(START_TIMEOUT, stream.broadcast?.announceSent ?? false))
    }, START_DEADLINE_MS)
    try {
      // Neither the connect nor the announce answer watches `signal`: a silent relay would hold the
      // start until the deadline, so each wait is raced against the abort
      const client = await Promise.race([this.#connection.client(m.relayUrl, stream.hold), aborted])
      signal.throwIfAborted()
      stream.broadcast = new StreamBroadcast(client, m.namespace, m.label, LADDERS[m.kind])
      await Promise.race([stream.broadcast.start(signal), aborted])
    } catch (e) {
      clearTimeout(deadline)
      // Dropped: the deadline or the lost connection has posted for it
      if (dropped()) return
      release(m.frames)
      // A stop aborted the start: a name that was announced is withdrawn and stays burnt (`stopped`);
      // else nothing was seen, and the card may start again (`cancelled`)
      if (stream.stopRequested) {
        const { broadcast } = stream
        if (broadcast?.announceSent) return this.#endStopped(m.id, stream, broadcast.stop())
        this.#end(m.id, stream, { type: 'cancelled' })
        return
      }
      // Announced before the failure: withdraw it, so viewers see the stream end
      const { broadcast } = stream
      if (broadcast?.announceSent) this.#end(m.id, stream, failed(errorMessage(e), true), broadcast.stop())
      else this.#end(m.id, stream, failed(errorMessage(e), false))
      return
    }
    clearTimeout(deadline)

    const { broadcast } = stream
    // Only a lost connection can drop the stream after its start has resolved
    if (dropped()) {
      broadcast.abandon()
      return
    }
    if (stream.stopRequested) {
      release(m.frames)
      return this.#endStopped(m.id, stream, broadcast.stop())
    }

    const spec: PipelineSpec = {
      id: m.id,
      label: m.label,
      kind: m.kind,
      ...(m.frames && { frames: m.frames }),
    }
    let pipeline: PipelineHandle
    // Once only, and only while this pipeline's stream is live: not after a stop or a lost connection
    const onFailed = (message: string) => {
      const current = this.#streams.get(m.id)
      if (current?.phase !== 'live' || current.pipeline !== pipeline) return
      this.#end(m.id, current, failed(message, true), pipeline.stop())
    }
    try {
      pipeline = this.#createPipeline(spec, broadcast, onFailed)
    } catch (e) {
      release(m.frames)
      this.#end(m.id, stream, failed(errorMessage(e), true), broadcast.stop())
      return
    }
    this.#streams.set(m.id, { phase: 'live', hold: stream.hold, pipeline })
    // `live` goes first: a failure on the first tick then follows it
    this.#post({ type: 'live', id: m.id })
    pipeline.start()
  }

  async #stop(id: number): Promise<void> {
    const stream = this.#streams.get(id)
    if (stream === undefined) return
    if (stream.phase === 'starting') {
      // Before the abort: the start's catch reads it
      stream.stopRequested = true
      stream.abort.abort(new Error('stopped'))
      return
    }
    await this.#endStopped(id, stream, stream.pipeline.stop())
  }
}

function failed(message: string, announced: boolean): Outcome {
  return { type: 'failed', message, announced }
}

/** Releases camera or screen frames that no pipeline reads: unread frames stall capture. */
function release(frames: ReadableStream<VideoFrame> | undefined): void {
  if (frames) background(`${LOG} frames cancel:`, frames.cancel())
}
