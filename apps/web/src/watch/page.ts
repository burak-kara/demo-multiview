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
import { formatMsfUrl } from 'moqtail/player'
import { logger } from 'moqtail/util'
import type { Page } from '../shell/router'
import { sessionPrefix, watchSession } from '../shell/session'
import { EMPTY_TEXT, MultiviewApp } from './app'
import { parseViewerConfig } from './config'
import { SourceDirectory } from './discovery'
import './elements/mv_player'
import './elements/mv_timeline'
import './elements/mv_wire_log'
import { sessionStatus } from './sessions'
import { SourceView } from './source_view'
import { TimelineModel } from './timeline_model'
import { WireLog } from './wire_log'

const LOG = 'watch/page'

/**
 * The header facts of the Watch page: the session shown (and `Watch mine`) · sessions · ALPN ·
 * relay host, then the switching-mode chips.
 */
const FACTS = `
  <ul class="facts" aria-label="Session">
    <li class="watched"></li>
    <li class="sessions">WebTransport sessions: –</li>
    <li class="mono">moqt-22</li>
    <li>relay <span class="mono relay-host">–</span></li>
  </ul>
  <ul class="chips" aria-label="Switching mode">
    <li class="chip chip-on">SWITCH_FROM</li>
    <li class="chip chip-off" title="later">SSTS (WIP)</li>
  </ul>`

/** The Watch page: the player on the left, the data timeline and the wire log on the right. */
const STAGE = `
  <div class="watch">
    <div class="stage">
      <mv-player
        role="group"
        aria-label="Player: keys 1–6 select a view, arrows move it, Shift+arrows resize it"
      ></mv-player>
    </div>
    <aside class="side">
      <section class="panel" aria-labelledby="timeline-title">
        <h2 id="timeline-title">Data timeline <span class="panel-note">last 20 s</span></h2>
        <mv-timeline></mv-timeline>
      </section>
      <section class="panel" aria-labelledby="log-title">
        <h2 id="log-title">Wire log <span class="panel-note">control messages</span></h2>
        <mv-wire-log></mv-wire-log>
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
  /** True while the page publishes a live stream. */
  hasLiveStream: () => boolean
  /** Shows the own session instead of the shared one (the `Watch mine` button). */
  watchMine: () => void
}

/**
 * The multi-view viewer as a page. `mount` builds the stage, the panels and the header facts and
 * starts a {@link MultiviewApp} on the session of `watchSession`: a valid `?session=`, else the
 * page's own. The facts name that session (`Your session` or `Shared session`); on a shared
 * session, while the page has a live stream, `Watch mine` calls `watchMine`. The viewer discovers
 * sources only once a view plays (MOQtail finding #31), so on the own session without `?sources=`
 * it starts with the live channels, and while it shows no view it adds each channel that goes
 * live. On the own session it admits only the live channels: the relay can still announce a
 * channel that stopped (MOQtail finding #34), and a channel that goes live after its NAMESPACE
 * came is admitted then. `unmount` stops the app (its views' players leave the shared client,
 * which then closes the session) and empties both elements.
 */
export class WatchPage implements Page {
  readonly #settings: WatchSettings
  #root: HTMLElement | undefined
  #facts: HTMLElement | undefined
  #app: MultiviewApp | undefined
  /** Stops following the own live channels. */
  #unsubscribe: (() => void) | undefined
  /** True once any view's player held a client: from then on, no client is a warning. */
  #seenClient = false

  constructor(settings: WatchSettings) {
    this.#settings = settings
  }

  mount(root: HTMLElement, facts: HTMLElement): void {
    this.#root = root
    this.#facts = facts
    facts.replaceChildren(fragment(FACTS))
    root.replaceChildren(fragment(STAGE))
    const { relayUrl, search, ownSession } = this.#settings
    const session = watchSession(search, ownSession)
    const relayHost = facts.querySelector('.relay-host')
    if (relayHost) relayHost.textContent = hostOf(relayUrl)
    this.#showWatched(facts, session)

    const player = required(root, 'mv-player')
    const timeline = required(root, 'mv-timeline')
    const wireLog = required(root, 'mv-wire-log')
    const log = new WireLog()
    wireLog.log = log
    const model = new TimelineModel({ timeOrigin: performance.timeOrigin })
    timeline.model = model

    const prefix = sessionPrefix(session.id)
    const linked = parseViewerConfig(search).sources
    const sources = session.own && linked.length === 0 ? [...this.#settings.liveChannels()] : linked
    const app = new MultiviewApp(
      { sources, prefix },
      {
        player,
        directory: new SourceDirectory(Tuple.fromUtf8Path(prefix)),
        model,
        timeline,
        log,
        wireLog,
        showSessions: (count) => this.#showSessions(count),
        storage: pageStorage(),
        createView: (sourceId) => {
          const namespace = Tuple.fromUtf8Path(`${prefix}/${sourceId}`)
          return new SourceView(sourceId, formatMsfUrl(relayUrl, namespace, 'catalog'), namespace)
        },
        now: () => performance.now(),
        ...(session.own && { admit: (sourceId: string) => this.#settings.liveChannels().includes(sourceId) }),
      },
    )
    // The player is on the page and defined by now, so the empty state is not reset by its first connection
    if (sources.length === 0) player.setEmpty(EMPTY_TEXT)
    this.#app = app
    if (session.own) {
      // Once a view plays, discovery reports new channels (NAMESPACE), maybe before they are live here
      this.#unsubscribe = this.#settings.onLive((channel) => {
        if (app.layout.size === 0) app.add(channel)
        else app.recheck()
      })
    }
    void start(app)
  }

  async unmount(): Promise<void> {
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
    const app = this.#app
    this.#app = undefined
    await app?.stop()
    this.#root?.replaceChildren()
    this.#facts?.replaceChildren()
    this.#root = this.#facts = undefined
  }

  /** `Your session <id>` or `Shared session <id>`, and `Watch mine` on a shared session while the page has a live stream. */
  #showWatched(facts: HTMLElement, session: { id: string; own: boolean }): void {
    const item = facts.querySelector('.watched')
    if (!item) return
    const id = document.createElement('span')
    id.className = 'mono'
    id.textContent = session.id
    item.append(`${session.own ? 'Your' : 'Shared'} session `, id)
    if (session.own || !this.#settings.hasLiveStream()) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'watch-mine'
    button.textContent = 'Watch mine'
    button.addEventListener('click', () => this.#settings.watchMine())
    item.append(button)
  }

  /** The header's session count: one shared session is the expectation, anything else is a warning. */
  #showSessions(count: number): void {
    const item = this.#facts?.querySelector('.sessions')
    if (!item) return
    this.#seenClient ||= count > 0
    const { text, state } = sessionStatus(count, this.#seenClient)
    item.textContent = text
    item.classList.toggle('ok', state === 'ok')
    item.classList.toggle('warning', state === 'warning')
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

/** The host and port of the relay URL, or the URL itself when it has none. */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
