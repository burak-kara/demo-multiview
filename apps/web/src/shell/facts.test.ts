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
import { CONNECTING, hostOf, NO_SESSIONS, renderFacts, sessionsText } from './facts'

/** The class lists of the bar's items, in order: the facts, then the chips. */
const items = (el: HTMLElement) => [...el.querySelectorAll('li')].map((item) => item.className)

test('renderFacts renders the whole bar once, with neutral values and the mode chips', () => {
  const el = document.createElement('div')
  el.append('old')
  renderFacts(el)
  expect(el.textContent).not.toContain('old')
  expect(el.querySelectorAll('ul.facts')).toHaveLength(1)
  expect([...el.children].map((child) => child.className)).toEqual(['facts', 'chips'])
  expect(items(el)).toEqual(['watched', 'sessions', 'mono', '', 'chip chip-on', 'chip chip-off'])
  expect(el.querySelector('.watched')?.childNodes).toHaveLength(0)
  const sessions = el.querySelector('.sessions')!
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
  expect(el.textContent).toContain('moqt-22')
  expect(el.querySelector('.relay-host')?.textContent).toBe('–')

  const chips = el.querySelector('ul.chips')!
  expect(chips.getAttribute('aria-label')).toBe('Switching mode')
  expect(el.querySelector('.chip-on')?.textContent).toBe('SWITCH_FROM')
  const off = el.querySelector<HTMLElement>('.chip-off')!
  expect(off.textContent).toBe('SSTS (WIP)')
  expect(off.title).toBe('Not in this demo yet')
})

test('setSession names the session and replaces the previous action', () => {
  const el = document.createElement('div')
  const header = renderFacts(el)
  const watched = el.querySelector('.watched')!
  const action = document.createElement('button')
  action.textContent = 'Watch mine'

  header.setSession({ id: '7b20e4d1', own: false }, action)
  expect(watched.textContent).toBe('Shared session 7b20e4d1Watch mine')
  expect(watched.querySelector('span.mono')?.textContent).toBe('7b20e4d1')
  expect(watched.lastChild).toBe(action)

  header.setSession({ id: '3f9a1c02', own: true })
  expect(watched.textContent).toBe('Your session 3f9a1c02')
  expect(el.querySelector('button')).toBeNull()
})

test('setRelay and setSessions update the items', () => {
  const el = document.createElement('div')
  const header = renderFacts(el)
  const sessions = el.querySelector('.sessions')!

  header.setRelay('moqt://other:9000')
  expect(el.querySelector('.relay-host')?.textContent).toBe('other:9000')

  header.setSessions({ text: sessionsText(1), state: 'ok' })
  expect(sessions.textContent).toBe('1 WebTransport session')
  expect(sessions.classList.contains('ok')).toBe(true)
  expect(sessions.classList.contains('warning')).toBe(false)

  header.setSessions({ text: sessionsText(2), state: 'warning' })
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(true)

  header.setSessions({ text: CONNECTING, state: 'connecting' })
  expect(sessions.textContent).toBe('connecting…')
  expect(sessions.classList.contains('warning')).toBe(false)

  header.setSessions(NO_SESSIONS)
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
})

test('sessionsText counts WebTransport sessions in the singular for one only', () => {
  expect(sessionsText(0)).toBe('0 WebTransport sessions')
  expect(sessionsText(1)).toBe('1 WebTransport session')
  expect(sessionsText(2)).toBe('2 WebTransport sessions')
  expect(NO_SESSIONS).toEqual({ text: '0 WebTransport sessions', state: 'idle' })
})

test('hostOf gives the host and port, or the text itself when it is not a URL', () => {
  expect(hostOf('moqt://relay.example:4433')).toBe('relay.example:4433')
  expect(hostOf('not a url')).toBe('not a url')
})
