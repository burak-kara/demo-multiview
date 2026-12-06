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

/** The ALPN of the MOQT draft that the app speaks. */
export const ALPN = 'moqt-22'

/** What the session count is: `ok` and `warning` mark the item; `connecting` and `idle` do not. */
export type SessionsState = 'ok' | 'warning' | 'connecting' | 'idle'

/**
 * The header facts of a page, as {@link renderFacts} made them. Its setters write to the items it
 * made, never to what the facts element holds later.
 */
export interface HeaderFacts {
  /** The item that names the session; a page can append its own controls to it. */
  readonly watched: HTMLElement
  /** Shows the host of `url` as the relay. */
  setRelay(url: string): void
  /** Shows `text` as the session count, marked as `state` says. */
  setSessions(text: string, state: SessionsState): void
}

/**
 * Replaces the children of `facts` with the session facts: `Your session <id>` or
 * `Shared session <id>` · the WebTransport session count · the ALPN · the relay host.
 */
export function renderFacts(facts: HTMLElement, session: { id: string; own: boolean }, relayUrl: string): HeaderFacts {
  const list = element('ul', 'facts')
  list.setAttribute('aria-label', 'Session')

  const watched = element('li', 'watched')
  watched.append(`${session.own ? 'Your' : 'Shared'} session `, element('span', 'mono', session.id))
  const sessions = element('li', 'sessions', 'WebTransport sessions: –')
  const relayHost = element('span', 'mono relay-host', hostOf(relayUrl))
  const relay = element('li')
  relay.append('relay ', relayHost)

  list.append(watched, sessions, element('li', 'mono', ALPN), relay)
  facts.replaceChildren(list)
  return {
    watched,
    setRelay(url) {
      relayHost.textContent = hostOf(url)
    },
    setSessions(text, state) {
      sessions.textContent = text
      sessions.classList.toggle('ok', state === 'ok')
      sessions.classList.toggle('warning', state === 'warning')
    },
  }
}

/** The host and port of the relay URL, or the URL itself when it has none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** A new `tag` element with the classes of `className` and the text `text`. */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== '') node.className = className
  node.textContent = text
  return node
}
