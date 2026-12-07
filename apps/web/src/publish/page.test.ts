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

import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { NO_SESSIONS, renderFacts, sessionsText } from '../shell/facts'
import { DEFAULT_RELAY } from '../shell/session'
import { type WatchSettings, WatchPage } from '../watch/page'
import { installMotionTokens } from '../watch/testing'
import { MAX_STREAMS } from './config'
import { MultiviewStreamCard } from './elements/multiview_stream_card'
import { PublishPage } from './page'
import type { FromWorker, ToWorker } from './protocol'
import { PublishService } from './service'

/** A stand-in worker: it records what the page posts, and `reply` posts to the page. */
class FakeWorker extends EventTarget {
  readonly posted: ToWorker[] = []
  readonly terminate = vi.fn()

  postMessage(message: ToWorker): void {
    this.posted.push(message)
  }

  reply(message: FromWorker): void {
    this.dispatchEvent(new MessageEvent('message', { data: message }))
  }
}

function rig() {
  const worker = new FakeWorker()
  const service = new PublishService({
    session: '3f9a1c02',
    createWorker: () => worker,
    capture: {
      camera: () => Promise.reject(new Error('no camera in tests')),
      screen: () => Promise.reject(new Error('no screen in tests')),
      frames: () => new ReadableStream<VideoFrame>(),
    },
  })
  const facts = document.createElement('div')
  const root = document.createElement('main')
  document.body.append(facts, root)
  // The shell renders the bar once
  const header = renderFacts(facts)
  const page = new PublishPage(service)
  page.mount(root, header)
  const cards = () => [...root.querySelectorAll('multiview-stream-card')]
  const add = root.querySelector<HTMLButtonElement>('button.add-card')!
  const relay = root.querySelector<HTMLInputElement>('input.relay')!
  return { worker, service, root, facts, header, page, cards, add, relay }
}

/** Names the first card `news` and makes it live. */
function goLive(service: PublishService, worker: FakeWorker): void {
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  service.start(first!.id)
  worker.reply({ type: 'live', id: first!.id })
}

beforeAll(installMotionTokens)

beforeEach(() => {
  document.body.replaceChildren()
  const devices = { enumerateDevices: () => Promise.resolve([]), addEventListener() {}, removeEventListener() {} }
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

test('the page renders one card at first', async () => {
  const { cards, root, page } = rig()
  expect(cards()).toHaveLength(1)
  expect(root.querySelector('.stream-count')?.textContent).toBe('1 of 6')
  expect(root.querySelector('.session-id')?.textContent).toBe('3f9a1c02')
  expect(root.querySelector('.note')?.textContent).toBe(
    "Live cards show frames encoded per second, dropped frames and the encoder queue. A frame rate below the source's, dropped frames or a growing queue mean the CPU cannot keep up; a slow network does not show here.",
  )
  await page.unmount()
  expect(root.childNodes).toHaveLength(0)
})

test('Add stops at 6', () => {
  const { cards, add, root } = rig()
  for (let i = 1; i < MAX_STREAMS; i++) add.click()
  expect(cards()).toHaveLength(MAX_STREAMS)
  expect(add.hidden).toBe(true)
  expect(root.querySelector('.stream-count')?.textContent).toBe('6 of 6')
})

test('the share row waits for a live stream; Copy writes the share link', async () => {
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const { service, worker, root } = rig()
  const copy = root.querySelector<HTMLButtonElement>('button.copy')!
  const open = root.querySelector<HTMLButtonElement>('button.open')!
  expect(root.querySelector('.share-url')?.textContent).toBe('Start a stream to get a share link.')
  expect(copy.disabled).toBe(true)
  expect(open.disabled).toBe(true)

  goLive(service, worker)
  const link = `${location.origin}/?session=3f9a1c02`
  expect(root.querySelector('.share-url')?.textContent).toBe(link)
  expect(copy.disabled).toBe(false)
  copy.click()
  expect(writeText).toHaveBeenCalledWith(link)
})

test('a change on the relay input calls setRelay with its value', () => {
  const { service, relay } = rig()
  const setRelay = vi.spyOn(service, 'setRelay')
  expect(relay.value).toBe(DEFAULT_RELAY)
  relay.value = 'moqt://relay.example:4433'
  relay.dispatchEvent(new Event('change'))
  expect(setRelay).toHaveBeenCalledWith('moqt://relay.example:4433')
  expect(service.relayUrl).toBe('moqt://relay.example:4433')
})

test('the relay input is read-only once connected, and editable after the last stop', () => {
  const { service, worker, relay } = rig()
  expect(relay.readOnly).toBe(false)
  goLive(service, worker)
  expect(service.holdsRelay).toBe(true)
  expect(relay.readOnly).toBe(true)
  worker.reply({ type: 'stopped', id: service.table.cards[0]!.id })
  expect(relay.readOnly).toBe(false)
})

test('Go Live starts the card, Stop stops it, and remove removes it', () => {
  const { service, worker, root, cards } = rig()
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  const action = () => root.querySelector<HTMLButtonElement>('multiview-stream-card button.action')!
  action().click()
  expect(worker.posted).toMatchObject([{ type: 'start', id: first!.id, namespace: 'multiview/3f9a1c02/news' }])
  worker.reply({ type: 'live', id: first!.id })
  action().click()
  expect(worker.posted.at(-1)).toEqual({ type: 'stop', id: first!.id })
  worker.reply({ type: 'stopped', id: first!.id })
  root.querySelector<HTMLButtonElement>('multiview-stream-card button.remove')!.click()
  expect(cards()).toHaveLength(0)
})

test('stats reach the card of their stream', () => {
  const { service, worker, root } = rig()
  goLive(service, worker)
  worker.reply({ type: 'stats', id: service.table.cards[0]!.id, fps: 10, dropped: 0, queue: 0 })
  expect(root.querySelector('multiview-stream-card .health')?.textContent).toBe('10 fps · 0 dropped · queue 0')
})

test('unmount leaves the streams running and stops following the service', async () => {
  const { service, worker, root, facts, page } = rig()
  goLive(service, worker)
  await page.unmount()
  expect(service.table.cards[0]!.state).toBe('live')
  expect(worker.posted.filter((m) => m.type === 'stop')).toEqual([])
  service.table.add()
  expect(root.childNodes).toHaveLength(0)
  // The bar is the shell's: it stays
  expect(facts.querySelector('ul.facts')).not.toBeNull()
})

test('the header shows the session, ALPN, relay and mode chips', () => {
  const { facts } = rig()
  expect(facts.textContent).toContain('Your session 3f9a1c02')
  expect(facts.textContent).toContain('moqt-22')
  expect(facts.querySelector('.chip-on')?.textContent).toBe('SWITCH_FROM')
  expect(facts.querySelector('.chip-off')?.textContent).toBe('SSTS (WIP)')
  expect(facts.querySelector('.relay-host')?.textContent).toBe(new URL(DEFAULT_RELAY).host)
  const sessions = facts.querySelector('.sessions')!
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
})

test('the header follows the connection', () => {
  const { service, worker, facts } = rig()
  const sessions = facts.querySelector('.sessions')!
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  service.start(first!.id)
  expect(sessions.textContent).toBe('connecting…')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)

  worker.reply({ type: 'live', id: first!.id })
  expect(sessions.textContent).toBe('1 WebTransport session')
  expect(sessions.classList.contains('ok')).toBe(true)

  worker.reply({ type: 'stopped', id: first!.id })
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.classList.contains('ok')).toBe(false)
  expect(sessions.classList.contains('warning')).toBe(false)
})

test('the header follows an accepted relay edit only', () => {
  const { service, worker, facts, relay } = rig()
  const host = () => facts.querySelector('.relay-host')?.textContent
  relay.value = 'moqt://other.example:4433'
  relay.dispatchEvent(new Event('change'))
  expect(host()).toBe('other.example:4433')

  goLive(service, worker)
  relay.value = 'moqt://third.example:4433'
  relay.dispatchEvent(new Event('change'))
  expect(service.relayUrl).toBe('moqt://other.example:4433')
  expect(relay.value).toBe('moqt://other.example:4433')
  expect(host()).toBe('other.example:4433')
})

test('after unmount, a service change does not write into the bar', async () => {
  const { service, worker, facts, header, page } = rig()
  await page.unmount()
  // The next page (Watch) sets the bar
  header.setSession({ id: '7b20e4d1', own: false })
  header.setRelay('moqt://watch.example:4433')
  header.setSessions(NO_SESSIONS)
  service.table.add()
  service.setRelay('moqt://other.example:4433')
  goLive(service, worker)
  expect(facts.querySelector('.relay-host')?.textContent).toBe('watch.example:4433')
  expect(facts.querySelector('.sessions')?.textContent).toBe('0 WebTransport sessions')
  expect(facts.textContent).toContain('Shared session 7b20e4d1')
})

test('a new page on the same service shows the same channel hints', async () => {
  const { service, root, header, page, add } = rig()
  add.click()
  add.click()
  const hints = () => [...root.querySelectorAll<HTMLInputElement>('input.channel')].map((input) => input.placeholder)
  const before = hints()
  expect(before).toHaveLength(3)
  expect(before.every((hint) => hint !== '')).toBe(true)
  await page.unmount()

  const next = new PublishPage(service)
  next.mount(root, header)
  expect(hints()).toEqual(before)
  await next.unmount()
})

/** Watch settings on the shared session `7b20e4d1` while the page has a live stream: `Watch mine` shows. */
const sharedWatch = (): WatchSettings => ({
  relayUrl: 'moqt://watch.example:4433',
  search: '?session=7b20e4d1',
  ownSession: '3f9a1c02',
  liveChannels: () => [],
  hasLiveStream: () => true,
  watchMine: () => {},
  onLive: () => () => {},
  // No relay in tests: the discovery session never opens
  openDiscovery: () => new Promise(() => {}),
})

/** The bar's items in order, by class, and whether it holds a button. */
const bar = (facts: HTMLElement) => ({
  items: [...facts.querySelectorAll('li')].map((item) => item.className),
  button: facts.querySelector('button') !== null,
})

test('Watch, then Publish, then Watch: the same bar, and Watch mine only on Watch', async () => {
  const { service, root, facts, header, page } = rig()
  await page.unmount()
  const watch = new WatchPage(sharedWatch())
  watch.mount(root, header)
  const onWatch = bar(facts)
  expect(onWatch.button).toBe(true)
  expect(facts.textContent).toContain('Shared session 7b20e4d1')
  // A count Watch reported
  header.setSessions({ text: sessionsText(2), state: 'warning' })
  await watch.unmount()

  const publish = new PublishPage(service)
  publish.mount(root, header)
  expect(bar(facts)).toEqual({ ...onWatch, button: false })
  expect(facts.textContent).toContain('Your session 3f9a1c02')
  expect(facts.querySelector('.relay-host')?.textContent).toBe(new URL(DEFAULT_RELAY).host)
  const sessions = facts.querySelector('.sessions')!
  expect(sessions.textContent).toBe('0 WebTransport sessions')
  expect(sessions.className).toBe('sessions')
  await publish.unmount()

  const again = new WatchPage(sharedWatch())
  again.mount(root, header)
  expect(bar(facts)).toEqual(onWatch)
  expect(facts.querySelectorAll('ul.chips')).toHaveLength(1)
  await again.unmount()
})

/** The `option` values of the first card's source select. */
const sourceOptions = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLOptionElement>('multiview-stream-card select.source option')].map((o) => o.value)

test('a devicechange during an enumeration lists again after it', async () => {
  const pending: ((devices: unknown[]) => void)[] = []
  let deviceChange: (() => void) | undefined
  const enumerateDevices = vi.fn(() => new Promise<unknown[]>((resolve) => pending.push(resolve)))
  const devices = {
    enumerateDevices,
    addEventListener: (_type: string, listener: () => void) => (deviceChange = listener),
    removeEventListener() {},
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
  const { root } = rig()
  const camera = (deviceId: string) => ({ kind: 'videoinput', deviceId, label: deviceId })
  expect(enumerateDevices).toHaveBeenCalledTimes(1)
  deviceChange!()
  expect(enumerateDevices).toHaveBeenCalledTimes(1)
  pending[0]!([camera('cam-a')])
  await vi.waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(2))
  pending[1]!([camera('cam-a'), camera('cam-b')])
  await vi.waitFor(() => expect(sourceOptions(root)).toEqual(['test', 'screen', 'camera:cam-a', 'camera:cam-b']))
})

test('the page sets each card once per change', () => {
  const { service, add } = rig()
  add.click()
  const update = vi.spyOn(MultiviewStreamCard.prototype, 'update')
  service.table.edit(service.table.cards[0]!.id, { channel: 'news' })
  expect(update).toHaveBeenCalledTimes(2)
  update.mockClear()
  service.table.edit(service.table.cards[1]!.id, { channel: 'quiz' })
  expect(update).toHaveBeenCalledTimes(2)
})

test('a stats tick updates the stats text only', () => {
  const { service, worker, root } = rig()
  goLive(service, worker)
  const select = root.querySelector<HTMLSelectElement>('select.source')!
  const update = vi.spyOn(MultiviewStreamCard.prototype, 'update')
  const options = select.options.length
  worker.reply({ type: 'stats', id: service.table.cards[0]!.id, fps: 10, dropped: 0, queue: 0 })
  expect(update).not.toHaveBeenCalled()
  expect(root.querySelector('select.source')).toBe(select)
  expect(select.options).toHaveLength(options)
})

test('Cancel on a starting card posts stop, and the card shows stopped on the worker reply', () => {
  const { service, worker, root } = rig()
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  const action = () => root.querySelector<HTMLButtonElement>('multiview-stream-card button.action')!
  action().click()
  expect(action().textContent).toBe('Cancel')
  action().click()
  expect(worker.posted.at(-1)).toEqual({ type: 'stop', id: first!.id })
  worker.reply({ type: 'stopped', id: first!.id })
  expect(root.querySelector('multiview-stream-card .state')?.textContent).toBe('stopped')
})

test('Cancel before the camera is granted returns the card to draft with no error text', () => {
  const { service, worker, root } = rig()
  const [first] = service.table.cards
  service.table.edit(first!.id, { kind: 'camera', channel: 'cam' })
  const action = () => root.querySelector<HTMLButtonElement>('multiview-stream-card button.action')!
  // The rig's camera rejects only after this synchronous test body: the capture is still pending
  action().click()
  expect(first!.state).toBe('starting')
  action().click()
  expect(first!.state).toBe('draft')
  expect(first!.message).toBeUndefined()
  expect(root.querySelector('multiview-stream-card .state')?.textContent).toBe('')
  expect(worker.posted).toEqual([])
})
