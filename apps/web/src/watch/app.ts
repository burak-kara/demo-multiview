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
import { background } from '../shell/background'
import type { ViewerConfig } from './config'
import type { DirectoryClient, DiscoveryClient, SourceDirectory } from './discovery'
import { DiscoverySession } from './discovery_session'
import type { MultiviewPlayer } from './elements/multiview_player'
import type { MultiviewTimeline } from './elements/multiview_timeline'
import type { MultiviewView } from './elements/multiview_view'
import type { MultiviewWireLog } from './elements/multiview_wire_log'
import { freeSpot, isValid, type Layout, leastCoveredSpot, MAX_VIEWS, preset, type Rect } from './grid'
import { type Choice, choose, rankLadder, type RenditionInfo, type Tier } from './ladder'
import { layoutKey, restoreLayout, savedRect, saveLayout } from './layout_store'
import { PanelLink } from './panel_link'
import type { SourceState, SourceViewEvents, ViewClient } from './source_view'
import { TimelineFeed } from './timeline_feed'
import type { TrackRef } from './track_ref'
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

/** What the app uses of a {@link SourceView}; tests give a fake. */
export interface ViewHandle {
  readonly sourceId: string
  readonly element: MultiviewView
  readonly state: SourceState
  readonly ladder: readonly RenditionInfo[]
  /** The client of the view's player; `undefined` until it connects. */
  readonly client: ViewClient | undefined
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
  admit?: (sourceId: string) => boolean
  /**
   * Opens a session of the app's own on the relay, for SUBSCRIBE_NAMESPACE while no view holds the
   * players' shared client (moqtail-ts does not export it). Without it, the app discovers sources only once
   * a view plays.
   */
  connect?: () => Promise<DiscoveryClient>
}

/** A rendition switch that a resize started, until its first frame. */
interface PendingSwitch {
  readonly renditionId: string
  readonly height: number
  readonly at: number
}

/** One shown view and what the app keeps of it; removing the record forgets all of it. */
interface ViewRecord {
  handle: ViewHandle
  /** The message of the view's `error` state. */
  error?: string
  /** The last choice applied to the view (not the ABR state the view reports). */
  choice?: Choice
  pending?: PendingSwitch
  /** The rank and tier of each track of the view's ladder. */
  tracks?: Map<string, { rank: number; tier: Tier }>
}

const heightOf = (ladder: readonly RenditionInfo[], id: string): number => ladder.find((r) => r.id === id)?.height ?? 0

/**
 * The viewer: one to six source views in one `<multiview-player>`, all on the players' one shared
 * client.
 *
 * - The sources of `?sources=` start in the saved layout of those sources, else the preset. A
 *   restored layout counts as the user's (touched). Only the user's layouts are saved.
 * - The directory follows the shared client: SUBSCRIBE_NAMESPACE on its first instance and again
 *   on each new one (a reconnect).
 * - While no view is shown, the app opens a discovery session of its own ({@link DiscoverySession}),
 *   and the directory and both feeds follow it. When a view's player brings the shared client, they
 *   move to it and the discovery session closes. Removing the last view opens a new one.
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
 * - The player and both panels are linked ({@link PanelLink}).
 * - A layout change applies a new choice to a view only when its rendition or priority changes;
 *   the switch delay runs from the resize to the first `rendition` event of the new rendition.
 * - When every view is in `error`, the player shows the first error and a retry, which recreates
 *   the failed views in place.
 * - `stop` ends it for good: no listener of the app runs and no view is made after it resolves.
 */
export class MultiviewApp {
  readonly #config: AppConfig
  readonly #deps: AppDeps
  readonly #views = new Map<string, ViewRecord>()
  /** The source id of each view element that `#show` made. */
  readonly #sourceIds = new WeakMap<Element, string>()
  readonly #feed: TimelineFeed
  readonly #wireFeed: WireLogFeed
  /** `undefined` without `connect`. */
  readonly #discovery: DiscoverySession | undefined
  /** Set by `start`. */
  #link: PanelLink | undefined
  #layout: Layout = new Map()
  /** The directory's last list. */
  #discovered: readonly string[] = []
  /** The admitted sources of `#discovered`. */
  #announced: readonly string[] = []
  #client: DirectoryClient | undefined
  #touched = false
  /** Whether the player shows an error: a view that fails alone does not hide what is not shown. */
  #errorShown = false
  #started = false
  /** Removes every DOM listener the app added. */
  readonly #listeners = new AbortController()
  /** Set by the first `stop`; later calls return it. */
  #stopping: Promise<void> | undefined
  /** For each view made by `#show`, removes the listeners the app put on it. */
  readonly #unbind = new Map<ViewHandle, () => void>()

  constructor(config: AppConfig, deps: AppDeps) {
    this.#config = config
    this.#deps = deps
    const prefix = Tuple.fromUtf8Path(config.prefix)
    this.#feed = new TimelineFeed(deps.model, prefix, (track) => this.#describe(track))
    // The feed calls this as the SUBSCRIBE's request ends, so now is that time
    this.#wireFeed = new WireLogFeed(deps.log, prefix, (sourceId, track) =>
      this.#feed.endLane(sourceId, track, deps.now()),
    )
    this.#discovery = deps.connect
      ? new DiscoverySession(deps.connect, this.#onClient, () => this.#onDiscoveryEnded())
      : undefined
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
    this.#showEmpty()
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
      background(LOG, this.#show(sourceId))
      this.#place(preset([sourceId]))
    } else {
      const rect = this.#savedRect(sourceId) ?? freeSpot(this.#layout) ?? leastCoveredSpot(this.#layout)
      this.#touched = true
      background(LOG, this.#show(sourceId))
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

  /** One of the page's own channels went live: an empty player adds it ({@link add}); else {@link recheck}. */
  onLive(channel: string): void {
    if (this.#views.size === 0) this.add(channel)
    else this.recheck()
  }

  /** Removes the view of `sourceId` and destroys its player; nothing else moves. */
  remove(sourceId: string): void {
    const record = this.#views.get(sourceId)
    if (!record) return
    this.#touched = true
    this.#views.delete(sourceId)
    this.#release(record.handle)
    this.#deps.player.removeView(sourceId)
    this.#linkViews()
    const layout = new Map(this.#layout)
    layout.delete(sourceId)
    this.#place(layout)
    this.#save()
    background(LOG, record.handle.destroy())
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
    const record = this.#views.get(sourceId)
    if (!record) return
    if (!isValid(rect)) {
      this.#deps.player.setLayout(this.#layout)
      return
    }
    this.#touched = true
    this.#place(new Map(this.#layout).set(sourceId, { ...rect }))
    this.#save()
    const choice = this.#choose(record)
    if (choice) {
      record.pending = {
        renditionId: choice.id,
        height: heightOf(record.handle.ladder, choice.id),
        at: this.#deps.now(),
      }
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
    const views = [...this.#views.values()].map(({ handle }) => handle)
    for (const view of views) this.#release(view)
    this.#views.clear()
    this.#feed.detach()
    this.#wireFeed.detach()
    this.#client = undefined
    // The pending `start` runs are not awaited: a view still starting may never settle
    await Promise.all([directory.detach(), ...views.map((view) => view.destroy()), this.#discovery?.close()])
  }

  #listen(): void {
    const { player, directory, timeline, wireLog } = this.#deps
    const { signal } = this.#listeners
    player.addEventListener(
      'layoutrequest',
      (event) => {
        const { sourceId, rect } = event.detail
        this.request(sourceId, rect)
      },
      { signal },
    )
    player.addEventListener('removerequest', (event) => this.remove(event.detail.sourceId), {
      signal,
    })
    player.addEventListener('addrequest', (event) => this.add(event.detail.sourceId), {
      signal,
    })
    player.addEventListener('resetrequest', () => this.reset(), { signal })
    player.addEventListener('retryrequest', () => this.#retry(), { signal })
    directory.on('change', this.#onDirectory)
    this.#link = new PanelLink(player, timeline, wireLog, (element) => this.#sourceIds.get(element), signal)
  }

  /**
   * Creates and starts the view of `sourceId` (it replaces a view of the same id in place). Its
   * place comes from the layout; its first choice is applied once it has started. The promise never
   * rejects (a failed start is logged). `createView` and `addView` may throw: that is a bug of the
   * caller, who checks the view count and the id first, so it is not caught.
   */
  #show(sourceId: string): Promise<void> {
    const view = this.#deps.createView(sourceId)
    const record: ViewRecord = { handle: view }
    this.#views.set(sourceId, record)
    this.#sourceIds.set(view.element, sourceId)
    this.#deps.player.addView(view.element, sourceId)
    this.#linkViews()
    this.#deps.player.setEmpty(undefined)
    const onState: SourceViewEvents['state'] = (state, message) => this.#onState(record, state, message)
    const onRendition: SourceViewEvents['rendition'] = (renditionId) => this.#onRendition(record, renditionId)
    const onPriority: SourceViewEvents['priorityupdate'] = (requestId, priority) => {
      this.#feed.requestUpdated(requestId, priority)
      this.#wireFeed.requestUpdated(requestId, priority)
    }
    view.on('state', onState)
    view.on('rendition', onRendition)
    view.on('priorityupdate', onPriority)
    // Bound before `start`, so no client is missed
    view.on('client', this.#onClient)
    const run = view.start()
    this.#unbind.set(view, () => {
      view.off('state', onState)
      view.off('rendition', onRendition)
      view.off('priorityupdate', onPriority)
      view.off('client', this.#onClient)
    })
    this.#showSessions()
    return run.then(
      () => void this.#choose(record),
      (error: unknown) => logger.warn(LOG, `view ${sourceId} did not start`, error),
    )
  }

  /** Recreates the views in `error` in place and hides the error. */
  #retry(): void {
    for (const [sourceId, { handle }] of [...this.#views]) {
      if (handle.state !== 'error') continue
      this.#release(handle)
      this.#deps.player.removeView(sourceId)
      background(LOG, handle.destroy())
      background(LOG, this.#show(sourceId))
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
  #choose(record: ViewRecord): Choice | undefined {
    const { handle } = record
    const rect = this.#layout.get(handle.sourceId)
    if (this.#views.get(handle.sourceId) !== record || !rect || handle.ladder.length === 0) return undefined
    const choice = choose(handle.ladder, rect)
    this.#describeLadder(record)
    const previous = record.choice
    if (previous?.id === choice.id && previous.priority === choice.priority) return undefined
    record.choice = choice
    handle.apply(choice).catch((error: unknown) => {
      logger.warn(LOG, `view ${handle.sourceId} did not switch to ${choice.id}`, error)
      if (record.choice !== choice) return
      if (previous) record.choice = previous
      else delete record.choice
      if (record.pending?.renditionId === choice.id) delete record.pending
    })
    return choice
  }

  /** Removes the listeners the app put on `view`. */
  #release(view: ViewHandle): void {
    this.#unbind.get(view)?.()
    this.#unbind.delete(view)
  }

  /** Gives the panel link the shown views' elements. */
  #linkViews(): void {
    this.#link?.setViews(new Map([...this.#views].map(([id, { handle }]) => [id, handle.element])))
  }

  /**
   * Follows `client` with the directory and both feeds: the discovery session's, or the players'
   * shared one. The shared client replaces the discovery session, which closes once the directory
   * has left it.
   */
  readonly #onClient = (client: DirectoryClient & WireLogClient): void => {
    if (this.#stopping) return
    // Every player emits the same shared instance: only a new one (a reconnect) is attached
    const moved = client === this.#client ? Promise.resolve() : this.#follow(client)
    if (this.#discovery) background(LOG, this.#discovery.replaceWith(client, moved))
    this.#showSessions()
  }

  /** Attaches both feeds and the directory to `client`; resolves once the directory has left the old one. */
  #follow(client: DirectoryClient & WireLogClient): Promise<void> {
    this.#client = client
    this.#feed.attach(client)
    this.#wireFeed.attach(client)
    return this.#deps.directory
      .attach(client)
      .catch((error: unknown) => logger.warn(LOG, 'SUBSCRIBE_NAMESPACE was not sent', error))
  }

  /**
   * The discovery session ended by itself. It is the client attached now (a view's client would
   * have replaced it first), so the directory and both feeds leave it.
   */
  #onDiscoveryEnded(): void {
    this.#feed.detach()
    this.#wireFeed.detach()
    background(LOG, this.#deps.directory.detach())
    this.#client = undefined
    this.#showSessions()
  }

  /** Opens the discovery session when no view is shown (the session ignores a second open). */
  #discover(): void {
    if (this.#stopping || this.#views.size > 0) return
    this.#discovery?.open()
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
    for (const [sourceId, { handle }] of this.#views) {
      if (previous.has(sourceId) && !this.#announced.includes(sourceId)) handle.markLeft()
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
        background(LOG, this.#show(id))
        this.#place(new Map(this.#layout).set(id, rect))
      }
    } else {
      const joining = this.#announced
        .filter((id) => !this.#views.has(id))
        .slice(0, Math.max(MAX_VIEWS - this.#views.size, 0))
      if (joining.length > 0) {
        for (const id of joining) background(LOG, this.#show(id))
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
  #describeLadder(record: ViewRecord): void {
    const { sourceId, ladder } = record.handle
    record.tracks = new Map(rankLadder(ladder).map(({ id, rank, tier }) => [id, { rank, tier }] as const))
    for (const [track, info] of record.tracks) this.#deps.model.describe(sourceId, track, info)
  }

  /** Gives a lane the rank and tier of its track, once it exists. */
  #describe({ sourceId, track }: TrackRef): void {
    const info = this.#views.get(sourceId)?.tracks?.get(track)
    if (info) this.#deps.model.describe(sourceId, track, info)
  }

  /**
   * Tells the header how many distinct clients the shown views' players and the discovery session
   * hold (none are not counted).
   */
  #showSessions(): void {
    const clients = new Set<object>()
    for (const { handle } of this.#views.values()) {
      if (handle.client) clients.add(handle.client)
    }
    const discovery = this.#discovery?.client
    if (discovery) clients.add(discovery)
    this.#deps.showSessions(clients.size, this.#views.size)
  }

  #onState(record: ViewRecord, state: SourceState, message: string | undefined): void {
    if (this.#views.get(record.handle.sourceId) !== record) return
    if (state === 'error') record.error = message ?? 'Error'
    else delete record.error
    this.#showError()
  }

  #onRendition(record: ViewRecord, renditionId: string): void {
    const { pending } = record
    if (this.#views.get(record.handle.sourceId) !== record || pending?.renditionId !== renditionId) return
    delete record.pending
    this.#deps.player.setSwitchDelay(this.#deps.now() - pending.at, pending.height)
  }

  /** Shows the first error while every view is in `error`; hides it otherwise. */
  #showError(): void {
    const records = [...this.#views.values()]
    const [first] = records
    if (first && records.every(({ handle }) => handle.state === 'error')) {
      this.#errorShown = true
      this.#deps.player.setError(first.error ?? 'Error')
    } else if (this.#errorShown) {
      this.#errorShown = false
      this.#deps.player.setError(undefined)
    }
  }

  /**
   * The preset of the shown views, in a stable order: the linked sources (`?sources=`) in link
   * order, then the others by id. The layout's order is also the order of keys 1–6.
   */
  #applyPreset(): void {
    const linked = this.#config.sources.filter((id) => this.#views.has(id))
    const others = [...this.#views.keys()].filter((id) => !linked.includes(id)).sort()
    this.#place(preset([...linked, ...others]))
    for (const record of this.#views.values()) this.#choose(record)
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
    return this.#deps.storage && savedRect(this.#deps.storage, layoutKey(this.#config.prefix), sourceId)
  }

  /** The saved layout of exactly `ids`; none for no ids (an empty layout would count as the user's). */
  #restore(ids: readonly string[]): Layout | undefined {
    return this.#deps.storage && ids.length > 0
      ? restoreLayout(this.#deps.storage, layoutKey(this.#config.prefix), ids)
      : undefined
  }

  #updateAvailable(): void {
    const ids = this.#announced.filter((id) => !this.#views.has(id))
    this.#deps.player.setAvailable(ids, this.#views.size >= MAX_VIEWS)
  }
}
