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
import { formatMsfUrl, parseMsfUrl } from 'moqtail/player'
import { logger } from 'moqtail/util'
import { background } from '../shell/background'
import { type HeaderFacts, NO_SESSIONS } from '../shell/facts'
import type { Page } from '../shell/router'
import { CATALOG_TRACK, sessionPrefix, watchSession } from '../shell/session'
import { MultiviewApp, type ViewHandle } from './app'
import { parseViewerConfig } from './config'
import { type DiscoveryClient, SourceDirectory } from './discovery'
import './elements/multiview_player'
import './elements/multiview_timeline'
import './elements/multiview_wire_log'
import { sessionStatus } from './sessions'
import { SourceView } from './source_view'
import { TIMELINE_WINDOW_MS, TimelineModel } from './timeline_model'
import { WireLog } from './wire_log'

const LOG = 'watch/page'

/**
 * The URL the players' shared client dials (the origin of a catalog URL under `prefix`), so that
 * discovery uses the same relay.
 */
export function playerOrigin(relayUrl: string, prefix: string): string {
  return parseMsfUrl(formatMsfUrl(relayUrl, Tuple.fromUtf8Path(prefix), CATALOG_TRACK)).url
}

/** The Watch page: the player on the left, the data timeline and the wire log on the right. */
const STAGE = `
  <div class="watch">
    <div class="stage">
      <multiview-player
        role="group"
        aria-label="Player: keys 1–6 select a view, arrows move it, Shift+arrows resize it"
      ></multiview-player>
    </div>
    <aside class="side">
      <section class="panel" aria-labelledby="timeline-title">
        <h2 id="timeline-title">Data timeline <span class="panel-note">last ${TIMELINE_WINDOW_MS / 1000} s</span></h2>
        <multiview-timeline></multiview-timeline>
      </section>
      <section class="panel" aria-labelledby="log-title">
        <h2 id="log-title">Wire log <span class="panel-note">control messages</span></h2>
        <multiview-wire-log></multiview-wire-log>
      </section>
    </aside>
  </div>`

/**
 * The settings of one Watch page: the relay to dial, the URL query to read the session and the
 * sources from, and the page's own publish session with its live channels.
 */
export interface WatchSettings {
  relayUrl: string
  search: string
  /** The session this page load publishes under. */
  ownSession: string
  /** The channels of the own session that are live now. */
  liveChannels: () => readonly string[]
  /** Calls the listener with each own channel that goes live; returns the function that removes it. */
  onLive: (listener: (channel: string) => void) => () => void
  /** Shows the own session instead of the shared one (the `Watch mine` button). */
  watchMine: () => void
  /** Opens a discovery session on the relay URL it is given (`openDiscovery`; tests give a fake). */
  openDiscovery: (url: string) => Promise<DiscoveryClient>
  /** Makes the view of a source; a {@link SourceView} when absent (tests give a fake). */
  createView?: (sourceId: string, catalogUrl: string, namespace: Tuple) => ViewHandle
}

/**
 * The multiview viewer as a page. `mount` sets the header bar, builds the stage and the panels
 * and starts a {@link MultiviewApp} on the session of `watchSession`: a valid `?session=`, else
 * the page's own. The bar names that session (`Your session` or `Shared session`); on a shared
 * session, while the page has a live stream, `Watch mine` calls `watchMine`. The session count
 * is {@link NO_SESSIONS} until the app reports one ({@link sessionStatus}). On a shared
 * session, while no view is shown, the app discovers sources on a session of its own
 * (`openDiscovery`) on the players' relay URL; the own session needs none, since the page knows
 * its live channels. A shared session without `?sources=` (a share link) shows no view at first:
 * "+" offers each announced channel. On the own session without `?sources=` it starts with the live
 * channels, and while it shows no view it adds each channel that goes live. On the own session it
 * admits only the live channels: the relay can still announce a channel that stopped, and a
 * channel that goes live after its NAMESPACE came is admitted then. `unmount`
 * stops writing to the bar, stops the app (its views' players leave the shared client, which then
 * closes the session; the discovery session closes too) and empties the page slot.
 */
export class WatchPage implements Page {
  readonly #settings: WatchSettings
  #root: HTMLElement | undefined
  /** The header bar, from `mount` to the start of `unmount`. */
  #header: HeaderFacts | undefined
  /** Removes the listeners the page added to the header bar. */
  #listeners: AbortController | undefined
  #app: MultiviewApp | undefined
  /** Stops following the own live channels. */
  #unsubscribe: (() => void) | undefined
  /**
   * True once a view's player held a client since the page last showed no view: from then on, no
   * client is a warning.
   */
  #seenClient = false

  constructor(settings: WatchSettings) {
    this.#settings = settings
  }

  mount(root: HTMLElement, header: HeaderFacts): void {
    this.#root = root
    this.#header = header
    this.#seenClient = false
    const { relayUrl, search, ownSession } = this.#settings
    const session = watchSession(search, ownSession)
    // Before the app starts: with sources, it reports a count at once
    header.setSession(session, this.#watchMine(session))
    header.setRelay(relayUrl)
    header.setSessions(NO_SESSIONS)
    root.replaceChildren(fragment(STAGE))

    const player = required(root, 'multiview-player')
    const timeline = required(root, 'multiview-timeline')
    const wireLog = required(root, 'multiview-wire-log')
    const log = new WireLog()
    wireLog.log = log
    const model = new TimelineModel({ timeOrigin: performance.timeOrigin })
    timeline.model = model

    const prefix = sessionPrefix(session.id)
    const linked = parseViewerConfig(search).sources
    const sources = session.own && linked.length === 0 ? [...this.#settings.liveChannels()] : linked
    const origin = playerOrigin(relayUrl, prefix)
    const app = new MultiviewApp(
      { sources, prefix, announced: session.own || linked.length > 0 ? 'join' : 'offer' },
      {
        player,
        directory: new SourceDirectory(Tuple.fromUtf8Path(prefix), CATALOG_TRACK),
        model,
        timeline,
        log,
        wireLog,
        showSessions: (clients, views) => this.#showSessions(clients, views),
        storage: pageStorage(),
        createView: (sourceId) => {
          const namespace = Tuple.fromUtf8Path(`${prefix}/${sourceId}`)
          const catalogUrl = formatMsfUrl(relayUrl, namespace, CATALOG_TRACK)
          return (
            this.#settings.createView?.(sourceId, catalogUrl, namespace) ??
            new SourceView(sourceId, catalogUrl, namespace)
          )
        },
        now: () => performance.now(),
        ...(!session.own && { connect: () => this.#settings.openDiscovery(origin) }),
        ...(session.own && { admit: (sourceId: string) => this.#settings.liveChannels().includes(sourceId) }),
      },
    )
    this.#app = app
    if (session.own) {
      // Once a view plays, discovery reports new channels (NAMESPACE), maybe before they are live here
      this.#unsubscribe = this.#settings.onLive((channel) => app.onLive(channel))
    }
    // The player is on the page and defined by now, so its first connection does not reset the empty text that start shows
    background(LOG, start(app))
  }

  async unmount(): Promise<void> {
    // The next page owns the bar from now on, also while the app stops
    this.#header = undefined
    this.#listeners?.abort()
    this.#listeners = undefined
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
    const app = this.#app
    this.#app = undefined
    await app?.stop()
    this.#root?.replaceChildren()
    this.#root = undefined
  }

  /** The `Watch mine` button on a shared session while the page has a live stream; else none. */
  #watchMine(session: { own: boolean }): HTMLButtonElement | undefined {
    if (session.own || this.#settings.liveChannels().length === 0) return undefined
    const listeners = new AbortController()
    this.#listeners = listeners
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'watch-mine'
    button.textContent = 'Watch mine'
    button.addEventListener('click', () => this.#settings.watchMine(), { signal: listeners.signal })
    return button
  }

  /** The header's session count ({@link sessionStatus}); a page with no view forgets the client it saw. */
  #showSessions(clients: number, views: number): void {
    const header = this.#header
    if (header === undefined) return
    this.#seenClient = views > 0 && (this.#seenClient || clients > 0)
    header.setSessions(sessionStatus(clients, views, this.#seenClient))
  }
}

/** Starts `app`; a failure is logged (the views show their own errors). */
async function start(app: MultiviewApp): Promise<void> {
  try {
    await app.start()
  } catch (error) {
    logger.warn(LOG, 'the viewer did not start', error)
  }
}

/** The nodes of the page's own static markup. */
function fragment(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

/** The element `selector` names in `root`, which the page's own markup holds. */
function required<K extends keyof HTMLElementTagNameMap>(root: HTMLElement, selector: K): HTMLElementTagNameMap[K] {
  const element = root.querySelector(selector)
  if (!element) throw new Error(`<${selector}> is missing from the Watch page`)
  return element
}

/** `localStorage`, or `undefined` where the page may not use it (the layout is then not kept). */
function pageStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch (error) {
    logger.warn(LOG, 'localStorage is not available: the layout is not kept', error)
    return undefined
  }
}
