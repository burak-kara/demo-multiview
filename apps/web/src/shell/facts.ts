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

/** The session count while a connection is on its way. */
export const CONNECTING = 'connecting…'

/** What the session count is: `ok` and `warning` mark the item; `connecting` and `idle` do not. */
export type SessionsState = 'ok' | 'warning' | 'connecting' | 'idle'

/** What the header shows for the session count. */
export interface SessionStatus {
  readonly text: string
  readonly state: SessionsState
}

/** `count` WebTransport sessions, in the words both pages use. */
export function sessionsText(count: number): string {
  return `${count} WebTransport session${count === 1 ? '' : 's'}`
}

/** No connection: `0 WebTransport sessions`, not marked. */
export const NO_SESSIONS: SessionStatus = { text: sessionsText(0), state: 'idle' }

/**
 * The header bar, as {@link renderFacts} made it. The page that is shown sets every value in its
 * `mount` and writes nothing from the start of its `unmount`.
 */
export interface HeaderFacts {
  /**
   * Names the session: `Your session <id>` or `Shared session <id>`, then `action` when given. It
   * replaces the previous session and action.
   */
  setSession(session: { id: string; own: boolean }, action?: HTMLElement): void
  /** Shows the host of `url` as the relay. */
  setRelay(url: string): void
  /** Shows the session count, marked as its state says. */
  setSessions(status: SessionStatus): void
}

/**
 * Replaces the children of `facts` with the header bar: the session · the WebTransport session
 * count · the ALPN · the relay host, then the switching-mode chips. The session is empty, the
 * count is {@link NO_SESSIONS} and the relay is `–` until a page sets them.
 */
export function renderFacts(facts: HTMLElement): HeaderFacts {
  const doc = facts.ownerDocument
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const node = doc.createElement(tag)
    if (className !== '') node.className = className
    node.textContent = text
    return node
  }

  const list = element('ul', 'facts')
  list.setAttribute('aria-label', 'Session')
  const watched = element('li', 'watched')
  const sessions = element('li', 'sessions')
  const relayHost = element('span', 'mono relay-host', '–')
  const relay = element('li')
  relay.append('relay ', relayHost)
  list.append(watched, sessions, element('li', 'mono', ALPN), relay)

  const chips = element('ul', 'chips')
  chips.setAttribute('aria-label', 'Switching mode')
  const ssts = element('li', 'chip chip-off', 'SSTS (WIP)')
  ssts.title = 'Not in this demo yet'
  chips.append(element('li', 'chip chip-on', 'SWITCH_FROM'), ssts)

  const header: HeaderFacts = {
    setSession({ id, own }, action) {
      watched.replaceChildren(`${own ? 'Your' : 'Shared'} session `, element('span', 'mono', id))
      if (action !== undefined) watched.append(action)
    },
    setRelay(url) {
      relayHost.textContent = hostOf(url)
    },
    setSessions({ text, state }) {
      sessions.textContent = text
      sessions.classList.toggle('ok', state === 'ok')
      sessions.classList.toggle('warning', state === 'warning')
    },
  }
  header.setSessions(NO_SESSIONS)
  // The chips come last: their `margin-inline-start: auto` pushes them to the end of the header
  facts.replaceChildren(list, chips)
  return header
}

/** The host and port of the relay URL, or the URL itself when it has none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
