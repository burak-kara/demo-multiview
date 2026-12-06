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

import { beforeEach, expect, test } from 'vitest'
import { EMPTY_TEXT } from './app'
import { WatchPage } from './page'

function rig() {
  const facts = document.createElement('div')
  const root = document.createElement('main')
  document.body.append(facts, root)
  return { facts, root }
}

beforeEach(() => {
  localStorage.clear()
  document.body.replaceChildren()
})

test('mount builds the stage, the panels and the facts; unmount leaves root and facts empty', async () => {
  const { root, facts } = rig()
  // A session without sources: the app starts, and no view (no real player) is made
  const page = new WatchPage({ relayUrl: 'moqt://relay.example:4433', search: '?session=3f9a1c02' })
  page.mount(root, facts)
  expect(root.querySelector('mv-player')).not.toBeNull()
  expect(root.querySelector('mv-timeline')).not.toBeNull()
  expect(root.querySelector('mv-wire-log')).not.toBeNull()
  expect(facts.textContent).toContain('moqt-22')
  expect(facts.textContent).toContain('relay.example:4433')
  expect(facts.textContent).toContain('SWITCH_FROM')
  expect(facts.textContent).toContain('SSTS')
  // No view yet, so no client to count
  expect(facts.querySelector('.sessions')?.textContent).toBe('WebTransport sessions: –')

  await page.unmount()
  expect(root.childNodes).toHaveLength(0)
  expect(facts.childNodes).toHaveLength(0)
})

test('without a session the player shows the empty text and unmount still empties both', async () => {
  const { root, facts } = rig()
  const page = new WatchPage({ relayUrl: 'moqt://127.0.0.1:4433', search: '' })
  page.mount(root, facts)
  expect(root.querySelector('mv-player')?.textContent).toContain(EMPTY_TEXT)

  await page.unmount()
  expect(root.childNodes).toHaveLength(0)
  expect(facts.childNodes).toHaveLength(0)
})
