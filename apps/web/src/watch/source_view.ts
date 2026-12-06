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

import type { Tuple } from 'moqtail/model'
import { liveBuffer, MOQtailPlayer, type MediaSourceElement } from 'moqtail/player'
import { Emitter, logger } from 'moqtail/util'
import type { MvView, ViewState } from './elements/mv_view'
import './elements/mv_view'
import type { Choice, RenditionInfo } from './ladder'
import { SubscriberPriority } from './subscriber_priority'

const LOG = 'viewer/source'
/** SUBSCRIBER_PRIORITY until the first `apply`: the lowest of the ladder (see `ladder.ts`). */
const INITIAL_PRIORITY = 192

/**
 * How long a view waits for its first catalog object after it subscribes. The relay can announce
 * a namespace whose publisher has left and answer its SUBSCRIBE with SUBSCRIBE_OK and no data
 * (MOQtail finding #34): such a view then says "Publisher left", not "Loading…". It is below the
 * player's own catalog timeout (10 s), so a catalog that comes later can still bring it back.
 */
export const CATALOG_WAIT_MS = 6_000

/** A view's state: see {@link SourceView} for what sets each one. */
export type SourceState = ViewState

/** The events of a {@link SourceView}. */
export interface SourceViewEvents {
  state: (state: SourceState, detail?: string) => void
  /** The rendition the source switched to (the player's `renditionchange`). */
  rendition: (id: string) => void
  /** A REQUEST_UPDATE went out for a subscription: the SUBSCRIBE's request ID and the priority sent. */
  priorityupdate: (requestId: bigint, priority: number) => void
}

const STATUS_TEXT: Record<SourceState, string> = {
  loading: 'Loading…',
  playing: '',
  left: 'Publisher left',
  error: 'Error',
}

/**
 * One source: a MOQtailPlayer drawing to the canvas of an `<mv-view>`, at a SUBSCRIBER_PRIORITY
 * and a pinned rendition that `apply` sets. Every view's player shares the page's one MOQT
 * session. The caller places `element` on the page and removes it.
 *
 * State: `loading` until the player emits `playing`; `playing` on `playing`; `error` on the
 * player's `error` event or a failed `start` (detail: the message). `left` by `markLeft` is
 * final: later player events no longer change it (the publisher's namespace ended). `left` also
 * when no catalog came within {@link CATALOG_WAIT_MS} of the player's first client (it subscribes
 * then) while the view was loading; that one ends with a later `catalog` event, which returns the
 * view to `loading`, and only then.
 */
export class SourceView {
  readonly sourceId: string
  readonly element: MvView
  readonly #catalogUrl: string
  readonly #createPlayer: () => MOQtailPlayer
  readonly #events = new Emitter<SourceViewEvents>()
  readonly #priority: SubscriberPriority
  #player: MOQtailPlayer | undefined
  #state: SourceState = 'loading'
  #lastPriority: number | undefined
  /** Settles when the running `apply` and those queued before it are done; never rejects. */
  #tail: Promise<void> = Promise.resolve()
  /** Counts `apply` calls: a queued call runs only if no newer call came after it. */
  #ticket = 0
  #destroyed = false
  /** Runs out {@link CATALOG_WAIT_MS} after the first client unless a catalog came first. */
  #catalogWait: ReturnType<typeof setTimeout> | undefined
  /** Set once the wait started, so a reconnect does not start it again. */
  #waited = false
  /** True while `left` comes from the catalog wait, not from `markLeft`. */
  #silent = false

  constructor(
    sourceId: string,
    catalogUrl: string,
    namespace: Tuple,
    createPlayer: () => MOQtailPlayer = defaultPlayer,
  ) {
    this.sourceId = sourceId
    this.#catalogUrl = catalogUrl
    this.#createPlayer = createPlayer
    this.#priority = new SubscriberPriority(namespace, INITIAL_PRIORITY, (requestId, priority) => {
      this.#lastPriority = priority
      this.#showBadge()
      this.#events.emit('priorityupdate', requestId, priority)
    })
    this.element = document.createElement('mv-view')
    this.element.label = sourceId
    this.#setState('loading')
  }

  get state(): SourceState {
    return this.#state
  }

  get player(): MOQtailPlayer {
    if (!this.#player) throw new Error(`view ${this.sourceId} is not started`)
    return this.#player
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
   * `error`, when the player cannot start.
   */
  async start(): Promise<void> {
    const player = this.#createPlayer()
    this.#player = player
    // Emitted before the player subscribes, and again after each reconnect
    player.on('client', (client) => {
      if (this.#destroyed) return
      this.#priority.attach(client)
      this.#waitForCatalog()
    })
    player.on('catalog', () => this.#onCatalog())
    player.on('playing', () => {
      this.#setState('playing')
      this.#showBadge()
    })
    player.on('error', (error) => {
      logger.warn(LOG, `view ${this.sourceId}`, error)
      this.#stopWaiting()
      this.#setState('error', error.message)
    })
    player.on('renditionchange', (_source, rendition) => {
      this.#showBadge()
      this.#events.emit('rendition', rendition.id)
    })
    player.source(this.#catalogUrl, { switchFrom: true }).sink(this.element.canvas)
    try {
      await player.start()
    } catch (error) {
      this.#setState('error', error instanceof Error ? error.message : String(error))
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
    this.#silent = false
    this.#setState('left')
  }

  /**
   * Stops following priorities and destroys the player; a switch in flight ends without effect.
   * Never rejects.
   */
  async destroy(): Promise<void> {
    this.#destroyed = true
    this.#stopWaiting()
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

  /** Starts the catalog wait once, on the first client: the player subscribes to the catalog next. */
  #waitForCatalog(): void {
    if (this.#waited) return
    this.#waited = true
    this.#catalogWait = setTimeout(() => {
      this.#catalogWait = undefined
      if (this.#state !== 'loading') return
      logger.warn(LOG, `view ${this.sourceId}: no catalog within ${CATALOG_WAIT_MS} ms: shown as publisher left`)
      this.#setState('left')
      this.#silent = true
    }, CATALOG_WAIT_MS)
  }

  #stopWaiting(): void {
    clearTimeout(this.#catalogWait)
    this.#catalogWait = undefined
  }

  /** A catalog came: the wait ends, and a view left by the wait loads again. */
  #onCatalog(): void {
    this.#stopWaiting()
    if (!this.#silent) return
    this.#silent = false
    this.#show('loading')
  }

  #setState(state: SourceState, detail?: string): void {
    if (this.#state === 'left') return
    this.#show(state, detail)
  }

  #show(state: SourceState, detail?: string): void {
    this.#state = state
    this.element.state = state
    this.element.message = detail ?? STATUS_TEXT[state]
    this.#events.emit('state', state, detail)
  }
}

function defaultPlayer(): MOQtailPlayer {
  return new MOQtailPlayer({ plugins: [liveBuffer({ targetLatency: 0.5 })] })
}
