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
import { CONNECTING, type HeaderFacts, NO_SESSIONS, sessionsText, type SessionStatus } from '../shell/facts'
import type { Page } from '../shell/router'
import { shareLink, streamNamespace } from '../shell/session'
import { Check, Copy, ExternalLink, icon, Plus } from '../watch/elements/icons'
import { listCameras } from './capture'
import { MAX_STREAMS, type SourceKind } from './config'
import './elements/multiview_stream_card'
import type { CameraInfo, CardEdit, MultiviewStreamCard } from './elements/multiview_stream_card'
import type { PublishService, StreamStats } from './service'
import type { StreamCard } from './streams'

const LOG = 'publish/page'

/** What the share row says while no stream is live. */
const NO_LINK = 'Start a stream to get a share link.'
/** How long Copy says "Copied". */
const COPIED_MS = 1500
/** The source kinds that one card at a time can use. */
const LIMITED_KINDS: readonly SourceKind[] = ['camera', 'screen']

/** The Publish page: the relay and the session, the share link, then the stream cards. */
const STAGE = `
  <div class="publish">
    <div class="publish-fields">
      <label class="field relay-field">
        <span class="label">Relay URL</span>
        <input class="relay input mono" type="text" spellcheck="false" autocomplete="off" />
      </label>
      <div class="field">
        <span class="label">Session</span>
        <span class="session-id mono"></span>
      </div>
    </div>
    <div class="field">
      <span class="label">Share link</span>
      <div class="share-row">
        <span class="share-url mono"></span>
        <div class="share-buttons">
          <button type="button" class="copy" title="Copy share link"><span class="copy-text">Copy</span></button>
          <button type="button" class="open" title="Open in new tab" aria-label="Open in new tab"></button>
        </div>
      </div>
    </div>
    <section class="streams" aria-labelledby="streams-title">
      <h2 id="streams-title" class="label">Streams <span class="stream-count"></span></h2>
      <div class="cards">
        <button type="button" class="add-card"><span>Add stream</span></button>
      </div>
      <p class="note">Live cards show frames encoded per second, dropped frames and the encoder queue. A frame rate below the source's, dropped frames or a growing queue mean the CPU cannot keep up; a slow network does not show here.</p>
    </section>
  </div>`

/** The elements of the page's own markup that it changes. */
interface Parts {
  relay: HTMLInputElement
  sessionId: HTMLElement
  shareUrl: HTMLElement
  copy: HTMLButtonElement
  copyText: HTMLElement
  open: HTMLButtonElement
  count: HTMLElement
  cards: HTMLElement
  add: HTMLButtonElement
}

/**
 * The header's session count on Publish: the page owns at most one connection, the publish
 * worker's. It is up (`ok`) while a card is live, on its way (`connecting`) while a card is
 * starting, and else {@link NO_SESSIONS}.
 */
export function publishSessions(cards: readonly StreamCard[]): SessionStatus {
  if (cards.some((card) => card.state === 'live')) return { text: sessionsText(1), state: 'ok' }
  if (cards.some((card) => card.state === 'starting')) return { text: CONNECTING, state: 'connecting' }
  return NO_SESSIONS
}

/**
 * The Publish page: it shows the {@link PublishService} of the page load and sends it the
 * visitor's commands. It opens with one draft card when the service has none. The relay field is
 * read-only while a stream is starting or live (the worker holds a connection to it). The share
 * link names the session only; until a stream is live, it is not given and Copy and Open are
 * disabled. The header bar names the own session, the publish worker's connection
 * ({@link publishSessions}) and the service's relay.
 *
 * `unmount` stops following the service and empties the page slot; the streams keep running, so
 * publishing continues on Watch.
 */
export class PublishPage implements Page {
  readonly #service: PublishService
  readonly #cards = new Map<number, MultiviewStreamCard>()
  #root: HTMLElement | undefined
  /** The header bar, from `mount` to the start of `unmount`. */
  #header: HeaderFacts | undefined
  #parts: Parts | undefined
  #cameras: readonly CameraInfo[] = []
  #listing = false
  #link: string | undefined
  #copied: ReturnType<typeof setTimeout> | undefined
  /** Removes every DOM listener the page added. */
  #listeners: AbortController | undefined

  constructor(service: PublishService) {
    this.#service = service
  }

  mount(root: HTMLElement, header: HeaderFacts): void {
    this.#root = root
    this.#header = header
    // No action: a `Watch mine` that Watch left goes; `#render` sets the relay and the count
    header.setSession({ id: this.#service.session, own: true })
    root.replaceChildren(fragment(STAGE))
    const parts = partsOf(root)
    this.#parts = parts
    parts.open.append(icon(ExternalLink))
    parts.copy.prepend(icon(Copy))
    parts.add.prepend(icon(Plus))
    parts.sessionId.textContent = this.#service.session

    const listeners = new AbortController()
    this.#listeners = listeners
    this.#listen(parts, listeners.signal)
    this.#service.on('change', this.#render)
    this.#service.on('stats', this.#onStats)
    if (this.#service.table.cards.length === 0) this.#service.table.add()
    this.#render()
    void this.#listCameras()
  }

  async unmount(): Promise<void> {
    this.#header = undefined
    this.#service.off('change', this.#render)
    this.#service.off('stats', this.#onStats)
    this.#listeners?.abort()
    this.#listeners = undefined
    clearTimeout(this.#copied)
    this.#cards.clear()
    this.#root?.replaceChildren()
    this.#root = this.#parts = undefined
  }

  #listen(parts: Parts, signal: AbortSignal): void {
    const service = this.#service
    parts.relay.addEventListener(
      'change',
      () => {
        const url = parts.relay.value.trim()
        if (url === '' || !service.setRelay(url)) parts.relay.value = service.relayUrl
      },
      { signal },
    )
    parts.copy.addEventListener('click', () => this.#copy(), { signal })
    parts.open.addEventListener(
      'click',
      () => {
        if (this.#link !== undefined) window.open(this.#link, '_blank', 'noopener')
      },
      { signal },
    )
    parts.add.addEventListener('click', () => service.table.add(), { signal })
    const { cards } = parts
    cards.addEventListener(
      'cardedit',
      (event) => {
        const { id, patch } = detail<CardEdit>(event)
        service.table.edit(id, patch)
      },
      { signal },
    )
    // Called within the click: a camera or screen capture needs its user activation
    cards.addEventListener('cardstart', (event) => service.start(detail<{ id: number }>(event).id), { signal })
    cards.addEventListener('cardstop', (event) => service.stop(detail<{ id: number }>(event).id), { signal })
    cards.addEventListener('cardremove', (event) => service.table.remove(detail<{ id: number }>(event).id), {
      signal,
    })
    if ('mediaDevices' in navigator)
      navigator.mediaDevices.addEventListener('devicechange', () => void this.#listCameras(), { signal })
  }

  readonly #render = (): void => {
    const parts = this.#parts
    const header = this.#header
    if (parts === undefined || header === undefined) return
    const service = this.#service
    const { table } = service

    header.setRelay(service.relayUrl)
    header.setSessions(publishSessions(table.cards))

    if (parts.relay !== document.activeElement) parts.relay.value = service.relayUrl
    parts.relay.readOnly = service.connected
    parts.relay.title = service.connected ? 'Stop every stream to change the relay.' : ''

    // The link names the session only; it is given once a stream is live, so it never opens on an empty session
    this.#link =
      service.liveChannels().length > 0 ? shareLink(location.origin, service.session, service.relayUrl) : undefined
    parts.shareUrl.textContent = this.#link ?? NO_LINK
    parts.shareUrl.classList.toggle('empty', this.#link === undefined)
    parts.copy.disabled = parts.open.disabled = this.#link === undefined

    const { cards } = table
    parts.count.textContent = `${cards.length} of ${MAX_STREAMS}`
    parts.add.hidden = cards.length >= MAX_STREAMS
    for (const [id, element] of this.#cards) {
      if (cards.some((card) => card.id === id)) continue
      element.remove()
      this.#cards.delete(id)
    }
    for (const card of cards) {
      let element = this.#cards.get(card.id)
      if (element === undefined) {
        element = document.createElement('multiview-stream-card')
        this.#cards.set(card.id, element)
        parts.cards.insertBefore(element, parts.add)
      }
      element.cameras = this.#cameras
      element.blocked = Object.fromEntries(
        LIMITED_KINDS.flatMap((kind) => {
          const reason = table.kindBlocked(card.id, kind)
          return reason === undefined ? [] : [[kind, reason]]
        }),
      )
      element.channelError = table.channelError(card.id)
      element.namespace = streamNamespace(service.session, card.channel)
      element.preview = service.stream(card.id)
      if (card.state !== 'live') element.stats = undefined
      element.card = card
    }
    // The camera labels and ids appear once the visitor allowed a camera
    const granted = cards.some((card) => card.kind === 'camera' && service.stream(card.id) !== undefined)
    if (granted && this.#cameras.some((camera) => camera.deviceId === '')) void this.#listCameras()
  }

  readonly #onStats = (id: number, stats: StreamStats): void => {
    const element = this.#cards.get(id)
    if (element !== undefined) element.stats = stats
  }

  async #listCameras(): Promise<void> {
    if (this.#listing || !('mediaDevices' in navigator)) return
    this.#listing = true
    try {
      const cameras = await listCameras()
      if (this.#parts === undefined) return
      this.#cameras = cameras
      this.#render()
    } catch (error) {
      logger.warn(LOG, 'the cameras could not be listed', error)
    } finally {
      this.#listing = false
    }
  }

  #copy(): void {
    const link = this.#link
    if (link === undefined) return
    navigator.clipboard.writeText(link).then(
      () => this.#showCopied(),
      (error: unknown) => logger.warn(LOG, 'the share link was not copied', error),
    )
  }

  /** Copy says "Copied" with a check for a moment. */
  #showCopied(): void {
    const parts = this.#parts
    if (parts === undefined) return
    const show = (copied: boolean) => {
      parts.copy.firstElementChild?.replaceWith(icon(copied ? Check : Copy))
      parts.copyText.textContent = copied ? 'Copied' : 'Copy'
    }
    show(true)
    clearTimeout(this.#copied)
    this.#copied = setTimeout(() => show(false), COPIED_MS)
  }
}

const detail = <T>(event: Event): T => (event as CustomEvent<T>).detail

/** The nodes of the page's own static markup. */
function fragment(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

function partsOf(root: HTMLElement): Parts {
  const part = <T extends HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector)
    if (!element) throw new Error(`${selector} is missing from the Publish page`)
    return element
  }
  return {
    relay: part('input.relay'),
    sessionId: part('.session-id'),
    shareUrl: part('.share-url'),
    copy: part('button.copy'),
    copyText: part('.copy-text'),
    open: part('button.open'),
    count: part('.stream-count'),
    cards: part('.cards'),
    add: part('button.add-card'),
  }
}
