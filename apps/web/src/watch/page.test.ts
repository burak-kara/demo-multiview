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

import type { MOQtailPlayer } from 'moqtail/player'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { NO_SESSIONS, renderFacts, sessionsText } from '../shell/facts'
import { EMPTY_TEXT, MultiviewApp, offerText } from './app'
import { type WatchSettings, WatchPage } from './page'
import { SourceView } from './source_view'
import { FakeClient } from './testing'

/** The page slot, and the header bar that the shell renders once into `facts`. */
function rig() {
  const facts = document.createElement('div')
  const root = document.createElement('main')
  document.body.append(facts, root)
  const header = renderFacts(facts)
  return { facts, root, header }
}

/**
 * Watch settings on the own session `3f9a1c02`, with no live channel; `fire` reports a channel
 * going live, `watchMine` records its calls.
 */
function settings(overrides: Partial<WatchSettings> = {}) {
  const listeners = new Set<(channel: string) => void>()
  const watchMine = vi.fn()
  const value: WatchSettings = {
    relayUrl: 'moqt://127.0.0.1:4433',
    search: '',
    ownSession: '3f9a1c02',
    liveChannels: () => [],
    hasLiveStream: () => false,
    watchMine,
    onLive: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // No relay in tests: the discovery session never opens unless a test gives one
    openDiscovery: () => new Promise(() => {}),
    ...overrides,
  }
  const fire = (channel: string) => listeners.forEach((listener) => listener(channel))
  return { value, listeners, fire, watchMine }
}

/** Lets the directory's subscription settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** The labels of the shown views. */
const labels = (root: HTMLElement) => [...root.querySelectorAll('multiview-view')].map((view) => view.label)

/** Views that never start, on players that hand the page `client` when the test connects them. */
function connectable() {
  vi.spyOn(SourceView.prototype, 'start').mockReturnValue(new Promise(() => {}))
  const listeners: ((client: FakeClient) => void)[] = []
  const player = { on: (_event: string, listener: (client: FakeClient) => void) => listeners.push(listener), off() {} }
  vi.spyOn(SourceView.prototype, 'player', 'get').mockReturnValue(player as unknown as MOQtailPlayer)
  return async () => {
    const client = new FakeClient()
    for (const listener of listeners) listener(client)
    await settle()
    return client
  }
}

/**
 * Views that never start, on one player whose `client` the app counts. `connect` sets that client
 * (`undefined` closes it) and reports it as the player does.
 */
function clientPlayer() {
  vi.spyOn(SourceView.prototype, 'start').mockReturnValue(new Promise(() => {}))
  let client: FakeClient | undefined
  const listeners: ((client: FakeClient) => void)[] = []
  const player = {
    get client() {
      return client
    },
    on: (_event: string, listener: (client: FakeClient) => void) => listeners.push(listener),
    off() {},
  }
  vi.spyOn(SourceView.prototype, 'player', 'get').mockReturnValue(player as unknown as MOQtailPlayer)
  return (next: FakeClient | undefined) => {
    client = next
    listeners.forEach((listener) => listener(next ?? new FakeClient()))
  }
}

/** Asks the player to close the view of `sourceId`, as its close button does. */
const closeView = (root: HTMLElement, sourceId: string) =>
  root.querySelector('multiview-player')!.dispatchEvent(new CustomEvent('removerequest', { detail: { sourceId } }))

/** `0 WebTransport sessions`, neither `ok` nor `warning`. */
function expectNoSessions(sessions: Element) {
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
}

beforeEach(() => {
  localStorage.clear()
  document.body.replaceChildren()
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('mount builds the stage and the panels and sets the bar; unmount empties root and leaves the bar', async () => {
  const { root, facts, header } = rig()
  // A session without sources: the app starts, and no view (no real player) is made
  const page = new WatchPage(settings({ relayUrl: 'moqt://relay.example:4433', search: '?session=3f9a1c02' }).value)
  page.mount(root, header)
  expect(root.querySelector('multiview-player')).not.toBeNull()
  expect(root.querySelector('multiview-timeline')).not.toBeNull()
  expect(root.querySelector('multiview-wire-log')).not.toBeNull()
  expect(facts.textContent).toContain('Your session 3f9a1c02')
  expect(facts.textContent).toContain('moqt-22')
  expect(facts.querySelector('.relay-host')?.textContent).toBe('relay.example:4433')
  expect(facts.querySelectorAll('ul.chips')).toHaveLength(1)

  await page.unmount()
  expect(root.childNodes).toHaveLength(0)
  expect(facts.textContent).toContain('SWITCH_FROM')
})

test('a share link (session only) discovers on the relay and offers each channel by "+"', async () => {
  const { root, facts, header } = rig()
  const discovery = new FakeClient()
  const openDiscovery = vi.fn(() => Promise.resolve(discovery))
  const page = new WatchPage(settings({ search: '?session=7b20e4d1', openDiscovery }).value)
  page.mount(root, header)
  await settle()
  expect(openDiscovery).toHaveBeenCalledWith('moqt://127.0.0.1:4433')
  expect(discovery.namespacePrefixes).toEqual(['/multiview/7b20e4d1'])

  discovery.announce('multiview/7b20e4d1', 'news')
  expect(labels(root)).toEqual([])
  expect(root.querySelector('.empty-text')?.textContent).toBe(offerText(1))
  expect(root.querySelector('.add-option')?.textContent).toBe('news')
  const sessions = facts.querySelector('.sessions')!
  expect(sessions.textContent).toBe('1 WebTransport session')
  expect(sessions.classList.contains('ok')).toBe(true)

  await page.unmount()
  expect(discovery.disconnectCount).toBe(1)
})

test('the own session opens no discovery session: with nothing live, the bar stays at 0', async () => {
  const { root, facts, header } = rig()
  const openDiscovery = vi.fn(() => Promise.resolve(new FakeClient()))
  const page = new WatchPage(settings({ openDiscovery }).value)
  page.mount(root, header)
  await settle()
  expect(openDiscovery).not.toHaveBeenCalled()
  expectNoSessions(facts.querySelector('.sessions')!)
  await page.unmount()
})

test('before any count, the bar shows 0 WebTransport sessions, not marked', async () => {
  const { root, facts, header } = rig()
  // A count left by the page shown before
  header.setSessions({ text: sessionsText(2), state: 'warning' })
  const page = new WatchPage(settings({ search: '?session=7b20e4d1' }).value)
  page.mount(root, header)
  const sessions = facts.querySelector('.sessions')!
  const unmarked = () => {
    expect(sessions.textContent).toBe('0 WebTransport sessions')
    expect(sessions.classList.contains('ok')).toBe(false)
    expect(sessions.classList.contains('warning')).toBe(false)
  }
  unmarked()
  // No view, so the app reports no count
  await settle()
  unmarked()
  await page.unmount()
})

test('a count reported once unmount started does not reach the bar', async () => {
  // One view whose player hands out a client, and an app whose stop waits for `release`
  const connect = clientPlayer()
  let release!: () => void
  vi.spyOn(MultiviewApp.prototype, 'stop').mockReturnValue(new Promise<void>((resolve) => (release = resolve)))
  const { root, facts, header } = rig()
  const sessions = facts.querySelector('.sessions')!
  const page = new WatchPage(settings({ liveChannels: () => ['news'] }).value)
  page.mount(root, header)
  expect(sessions.textContent).toBe('connecting…')
  connect(new FakeClient())
  expect(sessions.textContent).toBe('1 WebTransport session')

  const unmounting = page.unmount()
  // The next page sets the bar while the app still stops; then the client closes
  header.setSessions(NO_SESSIONS)
  connect(undefined)
  expectNoSessions(sessions)
  release()
  await unmounting
})

test('closing the last view leaves 0 WebTransport sessions, not marked', async () => {
  const connect = clientPlayer()
  const { root, facts, header } = rig()
  const sessions = facts.querySelector('.sessions')!
  const page = new WatchPage(settings({ liveChannels: () => ['news'] }).value)
  page.mount(root, header)
  connect(new FakeClient())
  expect(sessions.textContent).toBe('1 WebTransport session')

  closeView(root, 'news')
  expectNoSessions(sessions)
  await page.unmount()
})

test('closing views that never connected leaves 0 WebTransport sessions, not connecting', async () => {
  clientPlayer()
  const { root, facts, header } = rig()
  const sessions = facts.querySelector('.sessions')!
  const page = new WatchPage(settings({ search: '?session=7b20e4d1&sources=news' }).value)
  page.mount(root, header)
  expect(sessions.textContent).toBe('connecting…')

  closeView(root, 'news')
  expectNoSessions(sessions)
  await page.unmount()
})

test('views that lose their session warn; on the next visit they are connecting again', async () => {
  const connect = clientPlayer()
  const { root, facts, header } = rig()
  const sessions = facts.querySelector('.sessions')!
  const page = new WatchPage(settings({ liveChannels: () => ['news'] }).value)
  page.mount(root, header)
  connect(new FakeClient())
  connect(undefined)
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('warning')).toBe(true)
  await page.unmount()

  page.mount(root, header)
  expect(sessions.textContent).toBe('connecting…')
  await page.unmount()
})

test('the own session with no live channel shows the empty text, and unmount still empties root', async () => {
  const { root, header } = rig()
  const page = new WatchPage(settings().value)
  page.mount(root, header)
  expect(root.querySelector('multiview-player')?.textContent).toContain(EMPTY_TEXT)
  expect(EMPTY_TEXT).toBe('No stream in this session yet. Start one on the Publish tab, or open a share link.')

  await page.unmount()
  expect(root.childNodes).toHaveLength(0)
})

test('the own session without ?sources= starts with the live channels', async () => {
  // Views that never connect: their start stays pending, and their player is a stand-in
  vi.spyOn(SourceView.prototype, 'start').mockReturnValue(new Promise(() => {}))
  vi.spyOn(SourceView.prototype, 'player', 'get').mockReturnValue({ on() {}, off() {} } as unknown as MOQtailPlayer)
  const { root, header } = rig()
  const page = new WatchPage(settings({ liveChannels: () => ['news', 'quiz'] }).value)
  page.mount(root, header)
  expect([...root.querySelectorAll('multiview-view')].map((view) => view.label)).toEqual(['news', 'quiz'])
  await page.unmount()
})

test('own session, no views: a channel that goes live is added once', async () => {
  const add = vi.spyOn(MultiviewApp.prototype, 'add').mockImplementation(() => {})
  const { root, header } = rig()
  const { value, fire, listeners } = settings()
  const page = new WatchPage(value)
  page.mount(root, header)
  fire('news')
  expect(add.mock.calls).toEqual([['news']])
  await page.unmount()
  expect(listeners.size).toBe(0)
})

test('a shared session does not follow the own live channels', async () => {
  const add = vi.spyOn(MultiviewApp.prototype, 'add').mockImplementation(() => {})
  const { root, header } = rig()
  const { value, fire, listeners } = settings({ search: '?session=7b20e4d1', liveChannels: () => ['news'] })
  const page = new WatchPage(value)
  page.mount(root, header)
  expect(listeners.size).toBe(0)
  fire('quiz')
  expect(add).not.toHaveBeenCalled()
  await page.unmount()
})

test('own session with a view shown: a channel that goes live is left to discovery', async () => {
  vi.spyOn(SourceView.prototype, 'start').mockReturnValue(new Promise(() => {}))
  vi.spyOn(SourceView.prototype, 'player', 'get').mockReturnValue({ on() {}, off() {} } as unknown as MOQtailPlayer)
  const add = vi.spyOn(MultiviewApp.prototype, 'add')
  const { root, header } = rig()
  const { value, fire } = settings({ liveChannels: () => ['news'] })
  const page = new WatchPage(value)
  page.mount(root, header)
  expect(root.querySelectorAll('multiview-view')).toHaveLength(1)
  fire('quiz')
  expect(add).not.toHaveBeenCalled()
  await page.unmount()
})

test('own session: a discovered channel that is not live is not shown; one that goes live after its NAMESPACE joins', async () => {
  const connect = connectable()
  const live = ['news']
  const { root, header } = rig()
  const { value, fire } = settings({ liveChannels: () => live })
  const page = new WatchPage(value)
  page.mount(root, header)
  const client = await connect()
  // `old` stopped earlier: the relay still announces it (MOQtail finding #34)
  client.announce('multiview/3f9a1c02', 'news')
  client.announce('multiview/3f9a1c02', 'old')
  // `quiz` is announced before the page learns that it is live
  client.announce('multiview/3f9a1c02', 'quiz')
  await settle()
  expect(labels(root)).toEqual(['news'])

  live.push('quiz')
  fire('quiz')
  expect(labels(root)).toEqual(['news', 'quiz'])
  await page.unmount()
})

test('a shared session shows every discovered channel', async () => {
  const connect = connectable()
  const { root, header } = rig()
  const page = new WatchPage(settings({ search: '?session=7b20e4d1&sources=news', liveChannels: () => [] }).value)
  page.mount(root, header)
  const client = await connect()
  client.announce('multiview/7b20e4d1', 'news')
  client.announce('multiview/7b20e4d1', 'old')
  await settle()
  expect(labels(root)).toEqual(['news', 'old'])
  await page.unmount()
})

/** The `Watch mine` button in the facts, if any. */
const watchMineButton = (facts: HTMLElement) =>
  [...facts.querySelectorAll('button')].find((button) => button.textContent === 'Watch mine')

test('the own session shows "Your session <id>" and no Watch mine', async () => {
  const { root, facts, header } = rig()
  const page = new WatchPage(settings({ hasLiveStream: () => true }).value)
  page.mount(root, header)
  expect(facts.textContent).toContain('Your session 3f9a1c02')
  expect(watchMineButton(facts)).toBeUndefined()
  await page.unmount()
})

test('a shared session with a live own stream shows "Shared session <id>" and Watch mine, which calls watchMine', async () => {
  const { root, facts, header } = rig()
  const { value, watchMine } = settings({ search: '?session=7b20e4d1', hasLiveStream: () => true })
  const page = new WatchPage(value)
  page.mount(root, header)
  expect(facts.textContent).toContain('Shared session 7b20e4d1')
  const button = watchMineButton(facts)
  expect(button).toBeDefined()
  button!.click()
  expect(watchMine).toHaveBeenCalledOnce()
  await page.unmount()
})

test('a shared session without a live own stream shows no Watch mine', async () => {
  const { root, facts, header } = rig()
  const page = new WatchPage(settings({ search: '?session=7b20e4d1', hasLiveStream: () => false }).value)
  page.mount(root, header)
  expect(facts.textContent).toContain('Shared session 7b20e4d1')
  expect(watchMineButton(facts)).toBeUndefined()
  await page.unmount()
})

test('once unmount started, Watch mine does nothing', async () => {
  const { root, facts, header } = rig()
  const { value, watchMine } = settings({ search: '?session=7b20e4d1', hasLiveStream: () => true })
  const page = new WatchPage(value)
  page.mount(root, header)
  const button = watchMineButton(facts)!
  const unmounting = page.unmount()
  // The button stays in the bar until the next page names its session
  button.click()
  await unmounting
  expect(watchMine).not.toHaveBeenCalled()
})
