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

import { expect, test } from 'vitest'
import { hostOf, renderFacts } from './facts'

test('renderFacts shows the session, ALPN and relay host', () => {
  const el = document.createElement('div')
  el.append('old')
  renderFacts(el, { id: '3f9a1c02', own: true }, 'moqt://relay.example:4433')
  expect(el.textContent).toContain('Your session 3f9a1c02')
  expect(el.textContent).toContain('moqt-22')
  expect(el.textContent).toContain('relay.example:4433')
  expect(el.textContent).not.toContain('old')
  expect(el.querySelector('.sessions')?.textContent).toBe('WebTransport sessions: –')

  renderFacts(el, { id: '7b20e4d1', own: false }, 'moqt://relay.example:4433')
  expect(el.textContent).toContain('Shared session 7b20e4d1')
  expect(el.querySelectorAll('ul.facts')).toHaveLength(1)
})

test('setRelay and setSessions update the items', () => {
  const el = document.createElement('div')
  const facts = renderFacts(el, { id: '3f9a1c02', own: true }, 'moqt://relay.example:4433')
  const sessions = el.querySelector('.sessions')!

  facts.setRelay('moqt://other:9000')
  expect(el.querySelector('.relay-host')?.textContent).toBe('other:9000')

  facts.setSessions('1 WebTransport session', 'ok')
  expect(sessions.textContent).toBe('1 WebTransport session')
  expect(sessions.classList.contains('ok')).toBe(true)
  expect(sessions.classList.contains('warning')).toBe(false)

  facts.setSessions('2 WebTransport sessions', 'warning')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(true)

  facts.setSessions('0 WebTransport sessions', 'idle')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
})

test('watched is the item that names the session', () => {
  const el = document.createElement('div')
  const facts = renderFacts(el, { id: '3f9a1c02', own: true }, 'moqt://relay.example:4433')
  expect(facts.watched.classList.contains('watched')).toBe(true)
  expect(facts.watched.textContent).toBe('Your session 3f9a1c02')
})

test('hostOf gives the host and port, or the text itself when it is not a URL', () => {
  expect(hostOf('moqt://relay.example:4433')).toBe('relay.example:4433')
  expect(hostOf('not a url')).toBe('not a url')
})
