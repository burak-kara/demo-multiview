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

import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { MAX_STREAMS } from './config'
import { PublishPage } from './page'
import type { FromWorker, ToWorker } from './protocol'
import { PublishService } from './service'

/** A stand-in worker: it records what the page posts, and `reply` posts to the page. */
class FakeWorker extends EventTarget {
  readonly posted: ToWorker[] = []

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
    relayUrl: 'moqt://127.0.0.1:4433',
    worker,
    capture: {
      camera: () => Promise.reject(new Error('no camera in tests')),
      screen: () => Promise.reject(new Error('no screen in tests')),
      frames: () => new ReadableStream<VideoFrame>(),
    },
    location: { href: 'http://localhost:5173/publish' },
    history: { replaceState: vi.fn() },
  })
  const facts = document.createElement('div')
  const root = document.createElement('main')
  document.body.append(facts, root)
  const page = new PublishPage(service)
  page.mount(root, facts)
  const cards = () => [...root.querySelectorAll('mv-stream-card')]
  const add = root.querySelector<HTMLButtonElement>('button.add-card')!
  const relay = root.querySelector<HTMLInputElement>('input.relay')!
  return { worker, service, root, facts, page, cards, add, relay }
}

/** Names the first card `news` and makes it live. */
function goLive(service: PublishService, worker: FakeWorker): void {
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  service.start(first!.id)
  worker.reply({ type: 'live', id: first!.id })
}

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
  expect(root.textContent).toContain('These show CPU load, not a short uplink.')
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
  const link = `${location.origin}/?session=3f9a1c02&sources=news`
  expect(root.querySelector('.share-url')?.textContent).toBe(link)
  expect(copy.disabled).toBe(false)
  copy.click()
  expect(writeText).toHaveBeenCalledWith(link)
})

test('a change on the relay input calls setRelay with its value', () => {
  const { service, relay } = rig()
  const setRelay = vi.spyOn(service, 'setRelay')
  expect(relay.value).toBe('moqt://127.0.0.1:4433')
  relay.value = 'moqt://relay.example:4433'
  relay.dispatchEvent(new Event('change'))
  expect(setRelay).toHaveBeenCalledWith('moqt://relay.example:4433')
  expect(service.relayUrl).toBe('moqt://relay.example:4433')
})

test('the relay input is read-only once connected, and editable after the last stop', () => {
  const { service, worker, relay } = rig()
  expect(relay.readOnly).toBe(false)
  goLive(service, worker)
  expect(service.connected).toBe(true)
  expect(relay.readOnly).toBe(true)
  worker.reply({ type: 'stopped', id: service.table.cards[0]!.id })
  expect(relay.readOnly).toBe(false)
})

test('Go Live starts the card, Stop stops it, and remove removes it', () => {
  const { service, worker, root, cards } = rig()
  const [first] = service.table.cards
  service.table.edit(first!.id, { channel: 'news' })
  const action = () => root.querySelector<HTMLButtonElement>('mv-stream-card button.action')!
  action().click()
  expect(worker.posted).toMatchObject([{ type: 'start', id: first!.id, namespace: 'multiview/3f9a1c02/news' }])
  worker.reply({ type: 'live', id: first!.id })
  action().click()
  expect(worker.posted.at(-1)).toEqual({ type: 'stop', id: first!.id })
  worker.reply({ type: 'stopped', id: first!.id })
  root.querySelector<HTMLButtonElement>('mv-stream-card button.remove')!.click()
  expect(cards()).toHaveLength(0)
})

test('stats reach the card of their stream', () => {
  const { service, worker, root } = rig()
  goLive(service, worker)
  worker.reply({ type: 'stats', id: service.table.cards[0]!.id, fps: 10, dropped: 0, queue: 0 })
  expect(root.querySelector('mv-stream-card .health')?.textContent).toBe('10 fps · 0 dropped · queue 0')
})

test('unmount leaves the streams running and stops following the service', async () => {
  const { service, worker, root, facts, page } = rig()
  goLive(service, worker)
  await page.unmount()
  expect(service.table.cards[0]!.state).toBe('live')
  expect(worker.posted.filter((m) => m.type === 'stop')).toEqual([])
  service.table.add()
  expect(root.childNodes).toHaveLength(0)
  expect(facts.childNodes).toHaveLength(0)
})
