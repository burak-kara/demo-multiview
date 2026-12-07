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

import type { FullTrackName, Tuple } from 'moqtail/model'
import { eachClient, followData, liveBuffer, MOQtailPlayer, type MediaSourceElement } from 'moqtail/player'
import { Emitter, logger } from 'moqtail/util'
import type { MultiviewView, ViewState } from './elements/multiview_view'
import './elements/multiview_view'
import type { DirectoryClient } from './discovery'
import type { Choice, RenditionInfo } from './ladder'
import { SubscriberPriority } from './subscriber_priority'
import type { FeedClient } from './timeline_feed'
import type { WireLogClient } from './wire_log_feed'

const LOG = 'viewer/source'
/** SUBSCRIBER_PRIORITY until the first `apply`: the lowest of the ladder (see `ladder.ts`). */
const INITIAL_PRIORITY = 192

/**
 * How long a view waits for media data from each new client of its player (the first one, and
 * each one after a reconnect). The relay can announce a namespace whose publisher has left and
 * answer its SUBSCRIBEs with SUBSCRIBE_OK and no media (MOQtail finding #34), even after it
 * delivered a catalog: such a view then says "Publisher left", not "Loading…" or a frozen frame.
 */
export const FIRST_FRAME_WAIT_MS = 6_000

/** A view's state: see {@link SourceView} for what sets each one. */
export type SourceState = ViewState

/** What the app follows on a view's client: the directory, the timeline feed and the wire log. */
export type ViewClient = DirectoryClient & FeedClient & WireLogClient

/** The events of a {@link SourceView}. */
export interface SourceViewEvents {
  state: (state: SourceState, detail?: string) => void
  /** The player's client: the first one, and each one after a reconnect. */
  client: (client: ViewClient) => void
  /** The rendition the source switched to (the player's `renditionchange`). */
  rendition: (id: string) => void
  /** A REQUEST_UPDATE went out for a subscription: the SUBSCRIBE's request ID and the priority sent. */
  priorityupdate: (requestId: bigint, priority: number) => void
}

/** Where a view is; {@link SourceView} lists what moves it from one phase to another. */
type Phase =
  | { state: 'loading' }
  | { state: 'playing' }
  | { state: 'error'; message: string }
  | { state: 'left'; reason: 'done' | 'silent' }

/** The track name of the catalog (MSF-01 §5): its data is not media. */
const CATALOG_TRACK = 'catalog'
const decoder = new TextDecoder()

const STATUS_TEXT: Record<SourceState, string> = {
  loading: 'Loading…',
  playing: '',
  left: 'Publisher left',
  error: 'Error',
}

/**
 * One source: a MOQtailPlayer drawing to the canvas of a `<multiview-view>`, at a SUBSCRIBER_PRIORITY
 * and a pinned rendition that `apply` sets. Every view's player shares the page's one MOQT
 * session. The caller places `element` on the page and removes it.
 *
 * A view is in one of four phases. The element shows its state, and `state` is emitted on each
 * change:
 *
 * - `loading`: from the start until the view plays, fails or leaves.
 * - `playing`: entered from `loading` or `left/silent` on the player's `playing` event or on the
 *   first media data of the player's current client.
 * - `error` (detail: the message): entered on the player's `error` event or a failed `start`, from
 *   any phase except `left/done`. The player's `error` is final, so only Retry (a new view),
 *   `destroy` or `markLeft` (to `left/done`) ends this phase.
 * - `left`, with a reason:
 *   - `done`: the publisher's namespace ended (`markLeft`). It is final: no later event changes it.
 *   - `silent`: no media data came from the player's current client within
 *     {@link FIRST_FRAME_WAIT_MS}, while the view was `loading` or `playing`.
 *
 * Each new client of the player (the first one, and each one after a reconnect) starts the wait
 * again, unless the view is `left/done`. Media data is data of any track but the catalog in this
 * view's namespace: the players share one client, and every source has the same track names. Only
 * it stops the wait. The wait never replaces an `error`, so Retry stays available.
 */
export class SourceView {
  readonly sourceId: string
  readonly element: MultiviewView
  readonly #catalogUrl: string
  readonly #namespace: Tuple
  readonly #createPlayer: () => MOQtailPlayer
  readonly #events = new Emitter<SourceViewEvents>()
  readonly #priority: SubscriberPriority
  #player: MOQtailPlayer | undefined
  /** The promise of the first `start`. */
  #started: Promise<void> | undefined
  #client: ViewClient | undefined
  #phase: Phase = { state: 'loading' }
  #lastPriority: number | undefined
  /** Settles when the running `apply` and those queued before it are done; never rejects. */
  #tail: Promise<void> = Promise.resolve()
  /** Counts `apply` calls: a queued call runs only if no newer call came after it. */
  #ticket = 0
  #destroyed = false
  /** Runs out {@link FIRST_FRAME_WAIT_MS} after the current client unless media data came first. */
  #frameWait: ReturnType<typeof setTimeout> | undefined
  /** True once media data came from the player's current client. */
  #mediaSeen = false
  /** Stops following the player's data events. */
  #stopData: (() => void) | undefined
  /** Stops following the player's clients. */
  #stopClients: (() => void) | undefined

  constructor(
    sourceId: string,
    catalogUrl: string,
    namespace: Tuple,
    createPlayer: () => MOQtailPlayer = defaultPlayer,
  ) {
    this.sourceId = sourceId
    this.#catalogUrl = catalogUrl
    this.#namespace = namespace
    this.#createPlayer = createPlayer
    this.#priority = new SubscriberPriority(namespace, INITIAL_PRIORITY, (requestId, priority) => {
      this.#lastPriority = priority
      this.#showBadge()
      this.#events.emit('priorityupdate', requestId, priority)
    })
    this.element = document.createElement('multiview-view')
    this.element.label = sourceId
    this.#show()
  }

  get state(): SourceState {
    return this.#phase.state
  }

  /** The player's client; `undefined` until the player connects. */
  get client(): ViewClient | undefined {
    return this.#client
  }

  /** The rendition playing now, if the player has one. */
  get rendition(): string | undefined {
    return this.#activeRendition()?.id
  }

  /** The SUBSCRIBER_PRIORITY of this view's latest REQUEST_UPDATE. */
  get priority(): number | undefined {
    return this.#lastPriority
  }

  /** The source's renditions with a known height (video), from its catalog; empty before `start`. */
  get ladder(): RenditionInfo[] {
    const renditions = this.#source()?.getRenditions() ?? []
    return renditions.flatMap(({ id, height }) => (height === undefined ? [] : [{ id, height }]))
  }

  on<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.#events.on(event, listener)
  }

  /** Removes `listener`, the same function given to `on`, from `event`. */
  off<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.#events.off(event, listener)
  }

  /**
   * Starts the player on the source's catalog, with SWITCH_FROM, at priority 192 and with no
   * rendition pinned: the caller applies a choice once `ladder` is known. Rejects, in state
   * `error`, when the player cannot start. A later call returns the first call's promise; a call
   * after `destroy` resolves at once. A view never makes a second player.
   */
  start(): Promise<void> {
    if (this.#started) return this.#started
    if (this.#destroyed) return Promise.resolve()
    this.#started = this.#run()
    return this.#started
  }

  async #run(): Promise<void> {
    const player = this.#createPlayer()
    this.#player = player
    // Emitted before the player subscribes, and again after each reconnect
    this.#stopClients = eachClient(player, (client) => {
      this.#client = client
      this.#priority.attach(client)
      this.#waitForMedia()
      this.#events.emit('client', client)
      return () => undefined
    })
    this.#stopData = followData(player, (_event, _track, header) => {
      if (this.#destroyed || this.#mediaSeen || !this.#isMedia(player.client?.trackNameOf(header))) return
      this.#mediaSeen = true
      this.#stopWaiting()
      this.#play()
    })
    // Not a stop for the wait: the player emits `playing` again as it resumes after a reconnect
    player.on('playing', () => {
      this.#play()
      this.#showBadge()
    })
    player.on('error', (error) => {
      logger.warn(LOG, `view ${this.sourceId}`, error)
      this.#fail(error.message)
    })
    player.on('renditionchange', (_source, rendition) => {
      this.#showBadge()
      this.#events.emit('rendition', rendition.id)
    })
    player.source(this.#catalogUrl, { switchFrom: true }).sink(this.element.canvas)
    try {
      await player.start()
    } catch (error) {
      this.#fail(error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  /**
   * Applies `choice`: its priority, sent with REQUEST_UPDATE, then its rendition, pinned, which
   * switches with SWITCH_FROM. Calls run one at a time. A call queued behind a running one is
   * replaced by a newer call: it resolves, without effect, when the running one ends. When the
   * switch fails, the priority and the rendition selection held before the call come back (the
   * full selection before the first call) and the call rejects. After `destroy`, a call resolves
   * without effect.
   */
  apply(choice: Choice): Promise<void> {
    if (this.#destroyed) return Promise.resolve()
    const ticket = ++this.#ticket
    const run = this.#tail.then(() => {
      if (ticket === this.#ticket && !this.#destroyed) return this.#switch(choice)
    })
    this.#tail = run.catch(() => undefined)
    return run
  }

  /** The source's namespace ended (NAMESPACE_DONE): the view stays and says so. */
  markLeft(): void {
    this.#stopWaiting()
    if (!this.#isDone()) this.#enter({ state: 'left', reason: 'done' })
  }

  /**
   * Stops following priorities and destroys the player; a switch in flight ends without effect.
   * Never rejects.
   */
  async destroy(): Promise<void> {
    this.#destroyed = true
    this.#stopWaiting()
    this.#stopData?.()
    this.#stopData = undefined
    this.#stopClients?.()
    this.#stopClients = undefined
    this.#priority.detach()
    try {
      await this.#player?.destroy()
    } catch (error) {
      logger.warn(LOG, `view ${this.sourceId} could not destroy its player`, error)
    }
  }

  async #switch(choice: Choice): Promise<void> {
    const source = this.#source()
    if (!source) throw new Error(`view ${this.sourceId} has no media source`)
    const previousPriority = this.#priority.priority
    // The source keeps a new selection even when its switch fails, so the old one is restored
    const previousSelection = source
      .getRenditions()
      .filter((r) => r.selected)
      .map((r) => r.id)
    this.#priority.setPriority(choice.priority)

    try {
      await source.selectRenditions([choice.id])
    } catch (error) {
      if (this.#destroyed) return
      await this.#restore(source, previousPriority, previousSelection)
      throw error
    }
  }

  /** Goes back to the priority and the rendition selection held before a failed switch. */
  async #restore(source: MediaSourceElement, priority: number, selection: string[]): Promise<void> {
    this.#priority.setPriority(priority)
    try {
      await source.selectRenditions(selection)
    } catch (error) {
      logger.warn(LOG, `view ${this.sourceId} could not restore ${selection.join(', ')}`, error)
    }
  }

  #source(): MediaSourceElement | undefined {
    return this.#player?.mediaSources[0]
  }

  #activeRendition() {
    return this.#source()
      ?.getRenditions()
      .find((r) => r.active)
  }

  /** `<height>p · <priority>`, each part once it is known. */
  #showBadge(): void {
    const height = this.#activeRendition()?.height
    const parts = [height === undefined ? undefined : `${height}p`, this.#lastPriority?.toString()]
    this.element.badge = parts.filter((part) => part !== undefined).join(' · ')
  }

  /** Starts the wait for the new client's first media data: the player subscribes on it next. */
  #waitForMedia(): void {
    this.#stopWaiting()
    this.#mediaSeen = false
    if (this.#isDone()) return
    this.#frameWait = setTimeout(() => {
      this.#frameWait = undefined
      const { state } = this.#phase
      if (state !== 'loading' && state !== 'playing') return
      logger.warn(LOG, `view ${this.sourceId}: no media within ${FIRST_FRAME_WAIT_MS} ms: shown as publisher left`)
      this.#enter({ state: 'left', reason: 'silent' })
    }, FIRST_FRAME_WAIT_MS)
  }

  #stopWaiting(): void {
    clearTimeout(this.#frameWait)
    this.#frameWait = undefined
  }

  /** True for a track of this view's namespace other than the catalog. */
  #isMedia(name: FullTrackName | undefined): boolean {
    return name !== undefined && name.namespace.equals(this.#namespace) && decoder.decode(name.name) !== CATALOG_TRACK
  }

  /** Enters `playing` from `loading` or `left/silent`; does nothing in another phase. */
  #play(): void {
    const phase = this.#phase
    if (phase.state === 'loading' || (phase.state === 'left' && phase.reason === 'silent')) {
      this.#enter({ state: 'playing' })
    }
  }

  /** Enters `error` from any phase except `left/done`. */
  #fail(message: string): void {
    this.#stopWaiting()
    if (!this.#isDone()) this.#enter({ state: 'error', message })
  }

  #isDone(): boolean {
    return this.#phase.state === 'left' && this.#phase.reason === 'done'
  }

  /**
   * The only writer of the phase. Shows it on the element and emits `state` only when what the
   * element shows changes (`left/silent` to `left/done` does not).
   */
  #enter(phase: Phase): void {
    const before = this.#phase
    this.#phase = phase
    if (phase.state !== before.state || detailOf(phase) !== detailOf(before)) this.#show()
  }

  #show(): void {
    const { state } = this.#phase
    const detail = detailOf(this.#phase)
    this.element.state = state
    this.element.message = detail ?? STATUS_TEXT[state]
    this.#events.emit('state', state, detail)
  }
}

/** The detail of `state`: the message of an `error`. */
function detailOf(phase: Phase): string | undefined {
  return phase.state === 'error' ? phase.message : undefined
}

function defaultPlayer(): MOQtailPlayer {
  return new MOQtailPlayer({ plugins: [liveBuffer({ targetLatency: 0.5 })] })
}
