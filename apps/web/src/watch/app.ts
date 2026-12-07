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

import { Tuple } from 'moqtail/model'
import { logger } from 'moqtail/util'
import type { ViewerConfig } from './config'
import type { DirectoryClient, DiscoveryClient, SourceDirectory } from './discovery'
import type { MultiviewPlayer } from './elements/multiview_player'
import type { MultiviewTimeline } from './elements/multiview_timeline'
import type { MultiviewView } from './elements/multiview_view'
import type { MultiviewWireLog } from './elements/multiview_wire_log'
import { freeSpot, isValid, type Layout, leastCoveredSpot, MAX_VIEWS, preset, type Rect } from './grid'
import { type Choice, choose, rankLadder, type RenditionInfo, type Tier } from './ladder'
import { layoutKey, restoreLayout, savedRect, saveLayout } from './layout_store'
import type { SourceState, SourceViewEvents } from './source_view'
import { type FeedClient, type TrackId, TimelineFeed } from './timeline_feed'
import type { TimelineModel } from './timeline_model'
import type { WireLog } from './wire_log'
import { WireLogFeed, type WireLogClient } from './wire_log_feed'

const LOG = 'viewer/app'

/** What the empty player says: no view is shown and no source is announced. */
export const EMPTY_TEXT = 'No stream in this session yet. Start one on the Publish tab, or open a share link.'

/** What the empty player says when no view is shown and `count` sources are announced. */
export function offerText(count: number): string {
  return `${count} ${count === 1 ? 'channel' : 'channels'} in this session. Add one with + on the player bar.`
}

/**
 * What the app needs of the page's config: a viewer with a session, so a prefix, and what an
 * announced source does: it joins until the user changes the layout (`join`, the default), or it
 * is only offered by "+" (`offer`).
 */
export type AppConfig = Pick<ViewerConfig, 'sources'> & { prefix: string; announced?: 'join' | 'offer' }

/** What the app uses of a view's player: the shared client it emits on connect and reconnect. */
export interface ClientSource {
  /** The shared client while the player holds it. */
  readonly client?: object | undefined
  on(event: 'client', listener: (client: DirectoryClient & FeedClient & WireLogClient) => void): void
  off(event: 'client', listener: (client: DirectoryClient & FeedClient & WireLogClient) => void): void
}

/** What the app uses of a {@link SourceView}; tests give a fake. */
export interface ViewHandle {
  readonly sourceId: string
  readonly element: MultiviewView
  readonly state: SourceState
  readonly ladder: readonly RenditionInfo[]
  /** Exists once `start` is called. */
  readonly player: ClientSource
  on<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void
  off<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void
  start(): Promise<void>
  apply(choice: Choice): Promise<void>
  markLeft(): void
  destroy(): Promise<void>
}

/** What {@link MultiviewApp} works with. */
export interface AppDeps {
  player: MultiviewPlayer
  directory: SourceDirectory
  /** The data timeline's model and its element; the app feeds the model from the shared client. */
  model: TimelineModel
  timeline: MultiviewTimeline
  /** The wire log's rows and its element; the app feeds the log from the shared client. */
  log: WireLog
  wireLog: MultiviewWireLog
  /** Shows the number of distinct sessions the shown views use, and the number of shown views (the header). */
  showSessions(clients: number, views: number): void
  /** Where the layout is kept between visits; `undefined` when the page has no usable storage. */
  storage: Storage | undefined
  createView(sourceId: string): ViewHandle
  /** Milliseconds, for the switch delay. */
  now(): number
  /**
   * Whether a discovered source may be shown or offered; every source when absent. A source it
   * refuses does not join, is not offered by "+", and counts as not announced. Call
   * {@link MultiviewApp.recheck} when its answer may have changed.
   */
  admit?(sourceId: string): boolean
  /**
   * Opens a session of the app's own on the relay, for SUBSCRIBE_NAMESPACE while no view holds the
   * players' shared client (MOQtail finding #31). Without it, the app discovers sources only once
   * a view plays.
   */
  connect?(): Promise<DiscoveryClient>
}

/** The discovery session from its open to its end; `client` and its `sessionterminated` listener once set up. */
interface DiscoverySession {
  client?: DiscoveryClient
  ended?: (reason?: unknown) => void
}

/** A rendition switch that a resize started, until its first frame. */
interface PendingSwitch {
  readonly renditionId: string
  readonly height: number
  readonly at: number
}

const detail = <T>(event: Event): T => (event as CustomEvent<T>).detail

const heightOf = (ladder: readonly RenditionInfo[], id: string): number => ladder.find((r) => r.id === id)?.height ?? 0

/**
 * The viewer: one to six source views in one `<multiview-player>`, all on the players' one shared
 * client.
 *
 * - The sources of `?sources=` start in the saved layout of those sources, else the preset. A
 *   restored layout counts as the user's (touched). Only the user's layouts are saved.
 * - The directory follows the shared client: SUBSCRIBE_NAMESPACE on its first instance and again
 *   on each new one (a reconnect).
 * - While no view is shown, the app opens a discovery session of its own (`connect`), and the
 *   directory and both feeds follow it. When a view's player brings the shared client, they move
 *   to it and the discovery session closes. Removing the last view opens a new one.
 * - Once the user has changed the layout, a source announced later still takes its saved place
 *   (it may cover other views; no view moves); a source without one is offered by "+".
 * - Until the user first adds, removes, moves or resizes a view, every announced source joins (up
 *   to six) and the preset is applied again, linked sources first, then the others by id; after
 *   that, new sources are only offered by "+". With `announced: 'offer'`, no announced source
 *   joins: "+" offers each one.
 * - With no view, the player shows how many sources "+" offers ({@link offerText}), else
 *   {@link EMPTY_TEXT}.
 * - A shown source whose namespace ends (NAMESPACE_DONE) stays, marked "publisher left".
 * - Only the sources that `admit` accepts count as announced: the others neither join nor are
 *   offered by "+".
 * - The data timeline follows the shared client too (attached once per instance). Each lane is
 *   described with the rank and tier of its rendition (every track of the ladder).
 * - The wire log follows the shared client too. A subscription it sees end also ends its lane.
 * - The header gets the number of distinct clients among the views' players and the discovery
 *   session (expected 1).
 * - Linking: hovering or selecting a view highlights its source in the timeline and the wire log;
 *   hovering a lane or a log row highlights its view and the source in the other panel. Pausing
 *   the wire log pauses the timeline.
 * - A layout change applies a new choice to a view only when its rendition or priority changes;
 *   the switch delay runs from the resize to the first `rendition` event of the new rendition.
 * - When every view is in `error`, the player shows the first error and a retry, which recreates
 *   the failed views in place.
 * - `stop` ends it for good: no listener of the app runs and no view is made after it resolves.
 */
export class MultiviewApp {
  readonly #config: AppConfig
  readonly #deps: AppDeps
  readonly #views = new Map<string, ViewHandle>()
  readonly #errors = new Map<string, string>()
  /** The last choice applied to each view (not the ABR state the view reports). */
  readonly #choices = new Map<string, Choice>()
  readonly #pending = new Map<string, PendingSwitch>()
  readonly #feed: TimelineFeed
  readonly #wireFeed: WireLogFeed
  /** The rank and tier of each track of each view's ladder, by source id, then track. */
  readonly #described = new Map<string, Map<string, { rank: number; tier: Tier }>>()
  #hovered: string | undefined
  #layout: Layout = new Map()
  /** The directory's last list. */
  #discovered: readonly string[] = []
  /** The admitted sources of `#discovered`. */
  #announced: readonly string[] = []
  #client: DirectoryClient | undefined
  #discovery: DiscoverySession | undefined
  #touched = false
  #errorShown = false
  #started = false
  /** Removes every DOM listener the app added. */
  readonly #listeners = new AbortController()
  /** Set by the first `stop`; later calls return it. */
  #stopping: Promise<void> | undefined
  /** For each view made by `#show`, removes the listeners the app put on it and on its player. */
  readonly #unbind = new Map<ViewHandle, () => void>()

  constructor(config: AppConfig, deps: AppDeps) {
    this.#config = config
    this.#deps = deps
    const prefix = Tuple.fromUtf8Path(config.prefix)
    this.#feed = new TimelineFeed(deps.model, prefix, (track) => this.#describe(track))
    this.#wireFeed = new WireLogFeed(deps.log, prefix, (sourceId, track) => {
      // The feed calls this as the SUBSCRIBE's request ends, so now is that time
      const at = deps.now()
      // A publisher's PUBLISH_DONE ended the lane already (the timeline feed): only STOP_SENDING adds this
      if (deps.model.ended(sourceId, track, at)) deps.model.marker(sourceId, track, at, 'ENDED')
    })
  }

  /** Source id to rect, for every shown view. */
  get layout(): Layout {
    return new Map(this.#layout)
  }

  /** True after the user first added, removed, moved or resized a view, or once a saved layout was restored. */
  get touched(): boolean {
    return this.#touched
  }

  /** Shows the sources of the config and follows the player and the directory. Resolves once those views have started (or failed). */
  async start(): Promise<void> {
    if (this.#started || this.#stopping) return
    this.#started = true
    this.#listen()
    const ids = this.#config.sources
    const runs = ids.map((id) => this.#show(id))
    const restored = this.#restore(ids)
    // A restored layout is the user's, from an earlier visit: announced sources do not join it
    if (restored) this.#touched = true
    this.#place(restored ?? preset(ids))
    this.#updateAvailable()
    this.#discover()
    await Promise.all(runs)
  }

  /**
   * Adds the view of `sourceId` at its saved place, else in the first free spot, else at the
   * least-covered 4×2 spot. Into an empty player that the user has not changed yet, it is the first
   * open (as with `?sources=`): the preset, and the layout stays untouched. Does nothing for a
   * shown source or at six views.
   */
  add(sourceId: string): void {
    if (this.#stopping || this.#views.has(sourceId) || this.#views.size >= MAX_VIEWS) return
    if (this.#views.size === 0 && !this.#touched) {
      void this.#show(sourceId)
      this.#place(preset([sourceId]))
    } else {
      const rect = this.#savedRect(sourceId) ?? freeSpot(this.#layout) ?? leastCoveredSpot(this.#layout)
      this.#touched = true
      void this.#show(sourceId)
      this.#place(new Map(this.#layout).set(sourceId, rect))
      this.#save()
    }
    this.#updateAvailable()
  }

  /** Applies `admit` again to the discovered sources: a newly admitted one joins or is offered as when it is announced. */
  recheck(): void {
    if (this.#stopping) return
    this.#onDirectory(this.#discovered, 'update')
  }

  /** Removes the view of `sourceId` and destroys its player; nothing else moves. */
  remove(sourceId: string): void {
    const view = this.#views.get(sourceId)
    if (!view) return
    this.#touched = true
    this.#forget(sourceId)
    this.#views.delete(sourceId)
    this.#release(view)
    this.#deps.player.removeView(sourceId)
    if (this.#hovered === sourceId) this.#hover(undefined)
    const layout = new Map(this.#layout)
    layout.delete(sourceId)
    this.#place(layout)
    this.#save()
    void view.destroy()
    this.#discover()
    this.#showSessions()
    this.#updateAvailable()
    this.#showError()
    this.#showEmpty()
  }

  /**
   * Moves or resizes the view of `sourceId` to `rect`. A rect outside the grid or below 2×2 is
   * refused: the player goes back to the current layout. Overlap is allowed. An accepted rect is
   * saved and applies the view's new choice when it changed.
   */
  request(sourceId: string, rect: Rect): void {
    const view = this.#views.get(sourceId)
    if (!view) return
    if (!isValid(rect)) {
      this.#deps.player.setLayout(this.#layout)
      return
    }
    this.#touched = true
    this.#place(new Map(this.#layout).set(sourceId, { ...rect }))
    this.#save()
    const choice = this.#choose(view)
    if (choice) {
      this.#pending.set(sourceId, {
        renditionId: choice.id,
        height: heightOf(view.ladder, choice.id),
        at: this.#deps.now(),
      })
    }
    this.#updateAvailable()
  }

  /** Applies the preset to the shown views and saves it. */
  reset(): void {
    if (this.#stopping) return
    this.#applyPreset()
    this.#save()
  }

  /**
   * Stops for good: removes every listener the app added, detaches the directory and both feeds,
   * closes the discovery session and destroys every view, also those still starting. Resolves once
   * they are destroyed and the session is closed. Calls after the first return the same promise.
   */
  stop(): Promise<void> {
    this.#stopping ??= this.#stop()
    return this.#stopping
  }

  async #stop(): Promise<void> {
    this.#listeners.abort()
    const { directory } = this.#deps
    directory.off('change', this.#onDirectory)
    const views = [...this.#views.values()]
    for (const view of views) this.#release(view)
    this.#views.clear()
    for (const view of views) this.#forget(view.sourceId)
    this.#feed.detach()
    this.#wireFeed.detach()
    this.#client = undefined
    const discovery = this.#discovery?.client
    if (discovery && this.#discovery?.ended) discovery.off('sessionterminated', this.#discovery.ended)
    this.#discovery = undefined
    // The pending `start` runs are not awaited: a view still starting may never settle
    await Promise.all([
      directory.detach(),
      ...views.map((view) => view.destroy()),
      ...(discovery ? [close(discovery)] : []),
    ])
  }

  #listen(): void {
    const { player, directory } = this.#deps
    const { signal } = this.#listeners
    player.addEventListener(
      'layoutrequest',
      (event) => {
        const { sourceId, rect } = detail<{ sourceId: string; rect: Rect }>(event)
        this.request(sourceId, rect)
      },
      { signal },
    )
    player.addEventListener('removerequest', (event) => this.remove(detail<{ sourceId: string }>(event).sourceId), {
      signal,
    })
    player.addEventListener('addrequest', (event) => this.add(detail<{ sourceId: string }>(event).sourceId), {
      signal,
    })
    player.addEventListener('resetrequest', () => this.reset(), { signal })
    player.addEventListener('retryrequest', () => this.#retry(), { signal })
    directory.on('change', this.#onDirectory)

    const { timeline, wireLog } = this.#deps
    player.addEventListener('pointerover', (event) => this.#hover(this.#viewAt(event.target)), { signal })
    player.addEventListener('pointerleave', () => this.#hover(undefined), { signal })
    player.addEventListener(
      'viewselect',
      () => {
        wireLog.selected = player.selected
        this.#link()
      },
      { signal },
    )
    for (const panel of [timeline, wireLog]) {
      panel.addEventListener(
        'hoversource',
        (event) => {
          const { sourceId } = detail<{ sourceId: string | undefined }>(event)
          this.#highlight(sourceId ?? player.selected)
          for (const [id, view] of this.#views) view.element.highlighted = id === sourceId
        },
        { signal },
      )
    }
    wireLog.addEventListener(
      'pausechange',
      (event) => {
        const { paused } = detail<{ paused: boolean }>(event)
        if (wireLog.log) wireLog.log.paused = paused
        timeline.paused = paused
        wireLog.paused = paused
      },
      { signal },
    )
  }

  /**
   * Creates and starts the view of `sourceId` (it replaces a view of the same id in place). Its
   * place comes from the layout; its first choice is applied once it has started. The promise never
   * rejects (a failed start is logged). `createView` and `addView` may throw: that is a bug of the
   * caller, who checks the view count and the id first, so it is not caught.
   */
  #show(sourceId: string): Promise<void> {
    const view = this.#deps.createView(sourceId)
    this.#views.set(sourceId, view)
    this.#deps.player.addView(view.element, sourceId)
    this.#deps.player.setEmpty(undefined)
    const onState: SourceViewEvents['state'] = (state, message) => this.#onState(view, state, message)
    const onRendition: SourceViewEvents['rendition'] = (renditionId) => this.#onRendition(view, renditionId)
    const onPriority: SourceViewEvents['priorityupdate'] = (requestId, priority) => {
      this.#feed.requestUpdated(requestId, priority)
      this.#wireFeed.requestUpdated(requestId, priority)
    }
    view.on('state', onState)
    view.on('rendition', onRendition)
    view.on('priorityupdate', onPriority)
    const run = view.start()
    // The player exists once start is called; it emits `client` only after it connects
    const { player } = view
    player.on('client', this.#onClient)
    this.#unbind.set(view, () => {
      view.off('state', onState)
      view.off('rendition', onRendition)
      view.off('priorityupdate', onPriority)
      player.off('client', this.#onClient)
    })
    this.#showSessions()
    return run.then(
      () => void this.#choose(view),
      (error: unknown) => logger.warn(LOG, `view ${sourceId} did not start`, error),
    )
  }

  /** Recreates the views in `error` in place and hides the error. */
  #retry(): void {
    for (const [sourceId, view] of [...this.#views]) {
      if (view.state !== 'error') continue
      this.#forget(sourceId)
      this.#release(view)
      this.#deps.player.removeView(sourceId)
      void view.destroy()
      void this.#show(sourceId)
    }
    this.#showSessions()
    this.#deps.player.setLayout(this.#layout)
    this.#errorShown = false
    this.#deps.player.setError(undefined)
  }

  /**
   * Applies the choice for the view's current rect when it differs from the last one applied.
   * Returns it, or `undefined` when nothing was applied (no rect, ladder not known yet, or no
   * change). A failed apply is logged and forgotten, so a later layout change tries again.
   */
  #choose(view: ViewHandle): Choice | undefined {
    const { sourceId } = view
    const rect = this.#layout.get(sourceId)
    if (this.#views.get(sourceId) !== view || !rect || view.ladder.length === 0) return undefined
    const choice = choose(view.ladder, rect)
    this.#describeLadder(view)
    const previous = this.#choices.get(sourceId)
    if (previous?.id === choice.id && previous.priority === choice.priority) return undefined
    this.#choices.set(sourceId, choice)
    view.apply(choice).catch((error: unknown) => {
      logger.warn(LOG, `view ${sourceId} did not switch to ${choice.id}`, error)
      if (this.#choices.get(sourceId) !== choice) return
      if (previous) this.#choices.set(sourceId, previous)
      else this.#choices.delete(sourceId)
      if (this.#pending.get(sourceId)?.renditionId === choice.id) this.#pending.delete(sourceId)
    })
    return choice
  }

  /** Removes the listeners the app put on `view` and on its player. */
  #release(view: ViewHandle): void {
    this.#unbind.get(view)?.()
    this.#unbind.delete(view)
  }

  /**
   * Follows `client` with the directory and both feeds: the discovery session's, or the players'
   * shared one. The shared client ends the discovery session, which closes once the directory has
   * left it.
   */
  readonly #onClient = (client: DirectoryClient & WireLogClient): void => {
    if (this.#stopping) return
    const discovery = this.#discovery
    const replaced = discovery !== undefined && client !== discovery.client
    if (replaced) {
      if (discovery.client && discovery.ended) discovery.client.off('sessionterminated', discovery.ended)
      this.#discovery = undefined
    }
    this.#showSessions()
    // Every player emits the same shared instance: only a new one (a reconnect) is attached
    if (client === this.#client) {
      if (replaced && discovery.client) void close(discovery.client)
      return
    }
    this.#client = client
    this.#feed.attach(client)
    this.#wireFeed.attach(client)
    const attached = this.#deps.directory
      .attach(client)
      .catch((error: unknown) => logger.warn(LOG, 'SUBSCRIBE_NAMESPACE was not sent', error))
    if (replaced && discovery.client) {
      const left = discovery.client
      void attached.then(() => close(left))
    }
  }

  /**
   * Opens the discovery session when no view is shown and none is open. A session that sets up
   * after it was ended is closed at once; one that ends by itself is dropped (no retry).
   */
  #discover(): void {
    const { connect } = this.#deps
    if (!connect || this.#stopping || this.#views.size > 0 || this.#discovery) return
    const discovery: DiscoverySession = {}
    this.#discovery = discovery
    void this.#openDiscovery(connect, discovery)
  }

  async #openDiscovery(connect: () => Promise<DiscoveryClient>, discovery: DiscoverySession): Promise<void> {
    let client: DiscoveryClient
    try {
      client = await connect()
    } catch (error) {
      logger.warn(LOG, 'the discovery session did not open', error)
      if (this.#discovery === discovery) this.#discovery = undefined
      this.#showSessions()
      return
    }
    if (this.#discovery !== discovery) {
      await close(client)
      return
    }
    discovery.client = client
    const ended = (reason?: unknown): void => {
      if (this.#discovery !== discovery) return
      logger.warn(LOG, 'the discovery session ended', reason)
      client.off('sessionterminated', ended)
      this.#discovery = undefined
      // The ended session is the one attached now: leave it
      if (this.#client === client) {
        this.#feed.detach()
        this.#wireFeed.detach()
        void this.#deps.directory.detach()
        this.#client = undefined
      }
      this.#showSessions()
    }
    discovery.ended = ended
    client.on('sessionterminated', ended)
    this.#onClient(client)
  }

  /**
   * Follows the directory's list. A source that leaves it on an `update` (NAMESPACE_DONE) marks its
   * view left. A `reset` lists a new client's namespaces from empty: that is no NAMESPACE_DONE, so
   * it marks none.
   */
  readonly #onDirectory = (sources: readonly string[], cause: 'reset' | 'update'): void => {
    const previous = new Set(cause === 'reset' ? [] : this.#announced)
    this.#discovered = sources
    const { admit } = this.#deps
    this.#announced = [...new Set(sources)].filter((id) => !admit || admit(id))
    for (const [sourceId, view] of this.#views) {
      if (previous.has(sourceId) && !this.#announced.includes(sourceId)) view.markLeft()
    }
    if (this.#config.announced !== 'offer' && this.#join(previous)) return
    this.#updateAvailable()
    this.#showEmpty()
  }

  /**
   * Shows the announced sources that join: once the layout is touched, those that return to a
   * saved place; before, every one (up to six), in the preset. True when it applied the preset.
   */
  #join(previous: ReadonlySet<string>): boolean {
    if (this.#touched) {
      // A source that returns takes its saved place, even over other views; no view moves
      for (const id of this.#announced) {
        if (previous.has(id) || this.#views.has(id) || this.#views.size >= MAX_VIEWS) continue
        const rect = this.#savedRect(id)
        if (!rect) continue
        void this.#show(id)
        this.#place(new Map(this.#layout).set(id, rect))
      }
    } else {
      const joining = this.#announced
        .filter((id) => !this.#views.has(id))
        .slice(0, Math.max(MAX_VIEWS - this.#views.size, 0))
      if (joining.length > 0) {
        for (const id of joining) void this.#show(id)
        this.#applyPreset()
        return true
      }
    }
    return false
  }

  /** With no view: how many sources "+" offers ({@link offerText}), else {@link EMPTY_TEXT}. */
  #showEmpty(): void {
    if (this.#views.size > 0) return
    const count = this.#announced.length
    this.#deps.player.setEmpty(count === 0 ? EMPTY_TEXT : offerText(count))
  }

  /** Records the rank and tier of every track of the view's ladder and describes its lanes. */
  #describeLadder(view: ViewHandle): void {
    const tracks = new Map(rankLadder(view.ladder).map(({ id, rank, tier }) => [id, { rank, tier }] as const))
    this.#described.set(view.sourceId, tracks)
    for (const [track, info] of tracks) this.#deps.model.describe(view.sourceId, track, info)
  }

  /** Gives a lane the rank and tier of its track, once it exists. */
  #describe({ sourceId, track }: TrackId): void {
    const info = this.#described.get(sourceId)?.get(track)
    if (info) this.#deps.model.describe(sourceId, track, info)
  }

  /** The source id of the view that holds `target`, if any. */
  #viewAt(target: EventTarget | null): string | undefined {
    const element = target instanceof Element ? target.closest('multiview-view') : null
    return element ? element.label : undefined
  }

  #hover(sourceId: string | undefined): void {
    if (sourceId === this.#hovered) return
    this.#hovered = sourceId
    this.#link()
  }

  /** The timeline and the wire log mark the hovered view's source, else the selected one. */
  #link(): void {
    this.#highlight(this.#hovered ?? this.#deps.player.selected)
  }

  #highlight(sourceId: string | undefined): void {
    this.#deps.timeline.highlight(sourceId)
    this.#deps.wireLog.highlight(sourceId)
  }

  /**
   * Tells the header how many distinct clients the shown views' players and the discovery session
   * hold (none are not counted).
   */
  #showSessions(): void {
    const clients = new Set<object>()
    for (const view of this.#views.values()) {
      const { client } = view.player
      if (client) clients.add(client)
    }
    const discovery = this.#discovery?.client
    if (discovery) clients.add(discovery)
    this.#deps.showSessions(clients.size, this.#views.size)
  }

  #onState(view: ViewHandle, state: SourceState, message: string | undefined): void {
    if (this.#views.get(view.sourceId) !== view) return
    if (state === 'error') this.#errors.set(view.sourceId, message ?? 'Error')
    else this.#errors.delete(view.sourceId)
    this.#showError()
  }

  #onRendition(view: ViewHandle, renditionId: string): void {
    const { sourceId } = view
    const pending = this.#pending.get(sourceId)
    if (this.#views.get(sourceId) !== view || pending?.renditionId !== renditionId) return
    this.#pending.delete(sourceId)
    this.#deps.player.setSwitchDelay(this.#deps.now() - pending.at, pending.height)
  }

  /** Shows the first error while every view is in `error`; hides it otherwise. */
  #showError(): void {
    const views = [...this.#views.values()]
    const failed = views.length > 0 && views.every((view) => view.state === 'error')
    if (failed) {
      this.#errorShown = true
      this.#deps.player.setError(this.#errors.get(views[0]!.sourceId) ?? 'Error')
    } else if (this.#errorShown) {
      this.#errorShown = false
      this.#deps.player.setError(undefined)
    }
  }

  #forget(sourceId: string): void {
    this.#choices.delete(sourceId)
    this.#described.delete(sourceId)
    this.#pending.delete(sourceId)
    this.#errors.delete(sourceId)
  }

  /**
   * The preset of the shown views, in a stable order: the linked sources (`?sources=`) in link
   * order, then the others by id. The layout's order is also the order of keys 1–6.
   */
  #applyPreset(): void {
    const linked = this.#config.sources.filter((id) => this.#views.has(id))
    const others = [...this.#views.keys()].filter((id) => !linked.includes(id)).sort()
    this.#place(preset([...linked, ...others]))
    for (const view of this.#views.values()) this.#choose(view)
    this.#updateAvailable()
  }

  #place(layout: Layout): void {
    this.#layout = layout
    this.#deps.player.setLayout(layout)
  }

  /** Saves the layout; only one the user made (add, remove, move, resize, reset). */
  #save(): void {
    const { storage } = this.#deps
    if (storage) saveLayout(storage, layoutKey(this.#config.prefix), this.#layout)
  }

  /** The valid saved place of `sourceId`. */
  #savedRect(sourceId: string): Rect | undefined {
    const { storage } = this.#deps
    if (!storage) return undefined
    try {
      const rect = savedRect(storage, layoutKey(this.#config.prefix), sourceId)
      return rect
    } catch (error) {
      logger.warn(LOG, 'the saved layout could not be read', error)
      return undefined
    }
  }

  #restore(ids: readonly string[]): Layout | undefined {
    const { storage } = this.#deps
    if (!storage || ids.length === 0) return undefined
    try {
      return restoreLayout(storage, layoutKey(this.#config.prefix), ids)
    } catch (error) {
      logger.warn(LOG, 'the saved layout could not be read', error)
      return undefined
    }
  }

  #updateAvailable(): void {
    const ids = this.#announced.filter((id) => !this.#views.has(id))
    this.#deps.player.setAvailable(ids, this.#views.size >= MAX_VIEWS)
  }
}

/** Closes a discovery session; a failure is logged. */
async function close(client: DiscoveryClient): Promise<void> {
  try {
    await client.disconnect()
  } catch (error) {
    logger.warn(LOG, 'the discovery session did not close', error)
  }
}
