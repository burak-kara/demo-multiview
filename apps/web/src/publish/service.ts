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

import { Emitter, logger } from 'moqtail/util'
import { background } from '../shell/background'
import { errorMessage } from '../shell/errors'
import { DEFAULT_RELAY, streamNamespace } from '../shell/session'
import type { captureCamera, captureScreen, videoFrames } from './capture'
import type { FromWorker, ToWorker } from './protocol'
import { StreamTable, type StreamCard } from './streams'

const LOG = 'publisher/service'

/** The health of one live stream, as the worker reports it once a second. */
export interface StreamStats {
  fps: number
  dropped: number
  queue: number
}

/** The part of a `Worker` that the service uses. */
export type WorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener' | 'terminate'>

export interface PublishServiceDeps {
  session: string
  /** Makes the publish worker: once at construction, and again by the first start after a worker failed. */
  createWorker: () => WorkerPort
  capture: { camera: typeof captureCamera; screen: typeof captureScreen; frames: typeof videoFrames }
}

/**
 * One camera or screen capture, from its request until its stream ends. The entry of a card is
 * replaced by one with `stream` once the visitor granted it.
 */
interface Capture {
  readonly stream?: MediaStream
}

/**
 * The Publish page's streams: it keeps the stream table, captures cameras and screens, and drives
 * the publish worker. It emits `change` when the table, a capture or the connection changes, and
 * `stats` for each live stream once a second.
 */
export class PublishService extends Emitter<{
  change: () => void
  stats: (id: number, stats: StreamStats) => void
  /** A camera or screen capture was granted: the device labels are now listed. */
  capturegranted: () => void
}> {
  readonly session: string
  readonly table = new StreamTable()
  readonly #createWorker: PublishServiceDeps['createWorker']
  /** The publish worker; undefined after it failed, until the next `start` makes a new one. */
  #worker: WorkerPort | undefined
  readonly #capture: PublishServiceDeps['capture']
  /** The captures of starting and live camera and screen cards, by card id. */
  readonly #captures = new Map<number, Capture>()
  /**
   * The relay the streams go to: the default until the visitor edits it (`setRelay`). Never taken
   * from the page URL, so a crafted link cannot send a visitor's camera or screen elsewhere.
   */
  #relayUrl = DEFAULT_RELAY

  constructor(deps: PublishServiceDeps) {
    super()
    this.session = deps.session
    this.#createWorker = deps.createWorker
    this.#capture = deps.capture
    this.table.on('change', () => this.emit('change'))
    this.table.add()
    this.#worker = this.#spawn()
  }

  /** Makes a worker and listens to it; the returned worker is the current one. */
  #spawn(): WorkerPort {
    const worker = this.#createWorker()
    const onMessage = (event: Event) => this.#onMessage((event as MessageEvent<FromWorker>).data)
    // The worker's messages for these streams may never come, and its state differs from the
    // page's: the streams end as on a lost connection. The next start makes a new worker, not
    // this handler: a worker whose script fails to load fails again, and would loop
    const failed = (event: Event) => {
      logger.error(LOG, 'publish worker', event.type, event)
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', failed)
      worker.removeEventListener('messageerror', failed)
      worker.terminate()
      // Before `#endAll`: its `change` listeners must not reach the terminated worker
      this.#worker = undefined
      this.#endAll('The publish worker failed.')
    }
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', failed)
    worker.addEventListener('messageerror', failed)
    return worker
  }

  get relayUrl(): string {
    return this.#relayUrl
  }

  /**
   * True while a card is starting or live: the worker then holds a connection to `relayUrl`, so
   * the relay cannot change. False again once the last stream ended or the connection was lost.
   */
  get holdsRelay(): boolean {
    return cardsHoldRelay(this.table.cards)
  }

  /**
   * Sets the relay; refused while `holdsRelay`. The page URL keeps its `?relay=`: that one names the
   * relay of a shared session, which Watch dials (`watchRelay`).
   */
  setRelay(url: string): boolean {
    if (this.holdsRelay) return false
    this.#relayUrl = url
    this.emit('change')
    return true
  }

  /** The channels of the live cards, in card order: those a viewer can watch now. */
  liveChannels(): string[] {
    return this.table.cards.filter((c) => c.state === 'live').map((c) => c.channel)
  }

  /**
   * Calls `listener` with each channel that goes live from now on, once per channel (a channel
   * name is never live twice in a session). Returns the function that removes it.
   */
  onLive(listener: (channel: string) => void): () => void {
    let known = new Set(this.liveChannels())
    const onChange = () => {
      const live = this.liveChannels()
      for (const channel of live) if (!known.has(channel)) listener(channel)
      known = new Set(live)
    }
    this.on('change', onChange)
    return () => this.off('change', onChange)
  }

  /** The camera or screen capture of a card, for its preview, once the visitor granted it. */
  stream(id: number): MediaStream | undefined {
    return this.#captures.get(id)?.stream
  }

  /**
   * Starts a valid draft card. A camera or screen is requested within this call, before any
   * `await`: a screen share needs the user activation of the click that called it.
   */
  start(id: number): void {
    const card = this.#card(id)
    if (card === undefined || !this.table.beginStart(id)) return
    // Before the capture request: no camera or screen is asked for a stream that cannot start
    let worker: WorkerPort
    try {
      worker = this.#worker ??= this.#spawn()
    } catch (e) {
      logger.error(LOG, 'publish worker could not start:', e)
      this.table.markFailed(id, 'The publish worker could not start.', false)
      return
    }
    const message = {
      type: 'start',
      id,
      relayUrl: this.#relayUrl,
      namespace: streamNamespace(this.session, card.channel),
      label: card.channel,
      kind: card.kind,
    } as const satisfies ToWorker
    if (card.kind === 'test') {
      worker.postMessage(message)
      return
    }
    const pending: Capture = {}
    this.#captures.set(id, pending)
    // The executor runs now, and a capture function that throws becomes a rejection
    const capturing = new Promise<MediaStream>((resolve) =>
      resolve(card.kind === 'camera' ? this.#capture.camera(card.deviceId) : this.#capture.screen()),
    )
    background(LOG, this.#publishCapture(worker, pending, capturing, message))
  }

  /** Stops a starting or live card and its capture. */
  stop(id: number): void {
    const card = this.#card(id)
    if (card?.state !== 'starting' && card?.state !== 'live') return
    const capture = this.#captures.get(id)
    if (capture !== undefined && capture.stream === undefined) {
      // The worker has no start for it yet, so nothing was announced: the card returns to draft
      this.#release(id)
      this.table.cancelStart(id)
      return
    }
    // No worker: it failed, and `#endAll` is ending the cards. A `change` listener can stop a card
    // that it has not yet reached
    const worker = this.#worker
    if (worker === undefined) {
      logger.error(LOG, 'stop with no publish worker:', id)
      this.#release(id)
      this.table.markStopped(id, 'The publish worker failed.')
      return
    }
    worker.postMessage({ type: 'stop', id } satisfies ToWorker)
    this.#release(id)
  }

  /**
   * Starts the stream once the capture is granted. A capture granted after its card stopped is
   * stopped at once; a refused one returns the card to draft. `worker` is the worker of the start:
   * when it fails, `#endAll` forgets `pending`, so the capture is stopped and never posted to it.
   */
  async #publishCapture(
    worker: WorkerPort,
    pending: Capture,
    capturing: Promise<MediaStream>,
    message: Extract<ToWorker, { type: 'start' }>,
  ): Promise<void> {
    const { id } = message
    let stream: MediaStream | undefined
    try {
      stream = await capturing
      if (this.#captures.get(id) !== pending) {
        stopTracks(stream)
        return
      }
      const [track] = stream.getVideoTracks()
      if (track === undefined) throw new Error('The capture has no video track.')
      const frames = this.#capture.frames(track)
      worker.postMessage({ ...message, frames } satisfies ToWorker, [frames])
      const granted: Capture = { stream }
      this.#captures.set(id, granted)
      // The visitor ended the screen share, or the camera went away: the pipeline would keep
      // sending its last frame, so the stream stops
      track.addEventListener('ended', () => {
        if (this.#captures.get(id) === granted) this.stop(id)
      })
      this.emit('change')
      this.emit('capturegranted')
    } catch (e) {
      if (stream !== undefined) stopTracks(stream)
      this.#captureFailed(id, pending, e)
    }
  }

  /** The capture was refused or failed: the name was not announced, so the card returns to draft. */
  #captureFailed(id: number, pending: Capture, e: unknown): void {
    if (this.#captures.get(id) !== pending) return
    this.#captures.delete(id)
    logger.warn(LOG, 'capture failed:', e)
    const message = e instanceof DOMException && e.name === 'NotAllowedError' ? 'Permission denied' : errorMessage(e)
    this.table.markFailed(id, message, false)
  }

  #onMessage(m: FromWorker): void {
    switch (m.type) {
      case 'live':
        this.table.markLive(m.id)
        break
      case 'stopped':
        this.#release(m.id)
        this.table.markStopped(m.id)
        break
      case 'cancelled':
        // Nothing was announced: the card returns to draft and keeps its name
        this.#release(m.id)
        this.table.cancelStart(m.id)
        break
      case 'failed':
        this.#release(m.id)
        this.table.markFailed(m.id, m.message, m.announced)
        break
      case 'stats':
        this.emit('stats', m.id, { fps: m.fps, dropped: m.dropped, queue: m.queue })
        break
      case 'connection-lost':
        // The worker sends no other message for the streams that were starting or live
        logger.warn(LOG, 'connection lost:', m.message)
        this.#endAll('connection lost')
        break
    }
  }

  /** Ends every starting and live card with `message`, and stops every capture. */
  #endAll(message: string): void {
    Array.from(this.#captures.keys()).forEach((id) => this.#release(id))
    this.table.connectionLost(message)
  }

  /** Forgets a card's capture and stops its tracks. A capture still pending is stopped when it resolves. */
  #release(id: number): void {
    const capture = this.#captures.get(id)
    if (capture === undefined) return
    this.#captures.delete(id)
    if (capture.stream === undefined) return
    stopTracks(capture.stream)
    this.emit('change')
  }

  #card(id: number): StreamCard | undefined {
    return this.table.cards.find((c) => c.id === id)
  }
}

/** True while a card is starting or live: the publish worker then holds a connection to the relay. */
export function cardsHoldRelay(cards: readonly Readonly<StreamCard>[]): boolean {
  return cards.some((card) => card.state === 'starting' || card.state === 'live')
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}
