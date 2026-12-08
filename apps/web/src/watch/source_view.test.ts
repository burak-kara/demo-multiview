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
import { afterEach, expect, test, vi } from 'vitest'
import type { Choice } from './ladder'
import { FIRST_FRAME_WAIT_MS, SourceView, type SourceState } from './source_view'
import { cameraTuple, FakeClient } from './testing'

const NAMESPACE = cameraTuple(1)
const CATALOG_URL = 'moqt://127.0.0.1:4433/multiview/cam-1#catalog'
const HIGH: Choice = { id: 'high', rank: 0, priority: 64 }
const LOW: Choice = { id: 'low', rank: 1, priority: 192 }

interface Gate {
  promise: Promise<void>
  resolve(): void
  reject(error: Error): void
}

function gate(): Gate {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.useRealTimers()
})

/** Runs every queued task, so a switch that can start has started. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A media source with a 720p and a 180p rendition (and an audio track without height). */
class FakeSource {
  selected = ['high', 'low', 'audio']
  active = 'low'
  /** The ids of each `selectRenditions` call. */
  readonly switches: string[][] = []
  /** How many REQUEST_UPDATEs the client had sent when each switch started. */
  readonly updatesAtSwitch: number[] = []
  /** Holds the next switches until the test settles them; the others succeed at once. */
  readonly gates: Gate[] = []
  failNext = false

  constructor(readonly client: FakeClient) {}

  getRenditions() {
    return [
      { id: 'high', height: 720, active: this.active === 'high', selected: this.selected.includes('high') },
      { id: 'low', height: 180, active: this.active === 'low', selected: this.selected.includes('low') },
      { id: 'audio', active: false, selected: this.selected.includes('audio') },
    ]
  }

  /** Holds the next switch. */
  hold(): Gate {
    const g = gate()
    this.gates.push(g)
    return g
  }

  /** Like the player's switching set: the selection is set before the switch and stays if it fails. */
  async selectRenditions(ids: string[]): Promise<void> {
    this.switches.push(ids)
    this.updatesAtSwitch.push(this.client.updates.length)
    this.selected = ids
    const held = this.gates.shift()
    await (held ? held.promise : Promise.resolve())
    if (this.failNext) {
      this.failNext = false
      throw new Error('switch failed')
    }
    // It switches only when the active rendition is no longer selected
    if (!ids.includes(this.active)) this.active = ids[0]!
  }
}

type Listener = (...args: unknown[]) => void

/** A player that hands out `client` at once and lets the test emit its other events. */
class FakePlayer {
  readonly listeners = new Map<string, Listener[]>()
  readonly mediaSources: FakeSource[]
  sourceUrl: string | undefined
  destroyed = false

  constructor(
    source: FakeSource,
    public client: FakeClient,
  ) {
    this.mediaSources = [source]
  }

  /** The player reconnects: it holds `client` and emits it. */
  connect(client: FakeClient): void {
    this.client = client
    this.emit('client', client)
  }

  on(event: string, listener: Listener): void {
    if (event === 'client') listener(this.client)
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }

  off(event: string, listener: Listener): void {
    this.listeners.set(
      event,
      (this.listeners.get(event) ?? []).filter((l) => l !== listener),
    )
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }

  source(url: string) {
    this.sourceUrl = url
    return { sink: () => undefined }
  }

  start(): Promise<void> {
    return Promise.resolve()
  }

  destroy(): Promise<void> {
    this.destroyed = true
    return Promise.resolve()
  }
}

/** A started view whose `low` subscription (request 4) was accepted, the updates cleared. */
async function started() {
  const client = new FakeClient()
  const source = new FakeSource(client)
  const player = new FakePlayer(source, client)
  const view = new SourceView('cam-1', CATALOG_URL, NAMESPACE, () => player as unknown as MOQtailPlayer)
  document.body.append(view.element)
  await view.start()
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.accept(4n)
  await flush()
  client.updates.length = 0
  return { client, source, player, view }
}

test('start plays the catalog at priority 192 and pins no rendition', async () => {
  const client = new FakeClient()
  const source = new FakeSource(client)
  const player = new FakePlayer(source, client)
  const view = new SourceView('cam-1', CATALOG_URL, NAMESPACE, () => player as unknown as MOQtailPlayer)
  expect(view.state).toBe('loading')

  await view.start()
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.accept(4n)
  await flush()

  expect(player.sourceUrl).toBe(CATALOG_URL)
  expect(source.switches).toEqual([])
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 192 }])
  expect(view.priority).toBe(192)
})

test('apply sends the priority first, then pins the rendition', async () => {
  const { client, source, view } = await started()

  await view.apply(HIGH)

  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 64 }])
  expect(source.updatesAtSwitch).toEqual([1])
  expect(source.selected).toEqual(['high'])
  expect(view.rendition).toBe('high')
  expect(view.priority).toBe(64)
})

test('priorityupdate names the SUBSCRIBE and the priority of each REQUEST_UPDATE', async () => {
  const { view } = await started()
  const updates: [bigint, number][] = []
  view.on('priorityupdate', (requestId, priority) => updates.push([requestId, priority]))

  await view.apply(HIGH)

  expect(updates).toEqual([[4n, 64]])
})

test('apply restores priority and rendition when the switch fails', async () => {
  const { client, source, view } = await started()
  await view.apply(LOW)

  source.failNext = true
  await expect(view.apply(HIGH)).rejects.toThrow('switch failed')
  await flush()

  expect(client.updates.map((u) => u.priority)).toEqual([64, 192])
  expect(source.switches).toEqual([['low'], ['high'], ['low']])
  expect(source.selected).toEqual(['low'])
  expect(view.priority).toBe(192)
})

test('a failed first apply restores the full selection and priority 192', async () => {
  const { client, source, view } = await started()
  source.failNext = true

  await expect(view.apply(HIGH)).rejects.toThrow('switch failed')
  await flush()

  expect(source.selected).toEqual(['high', 'low', 'audio'])
  expect(source.active).toBe('low')
  expect(client.updates.map((u) => u.priority)).toEqual([64, 192])
  expect(view.priority).toBe(192)
})

test('apply after a failed switch tries again', async () => {
  const { source, view } = await started()
  source.failNext = true
  await expect(view.apply(HIGH)).rejects.toThrow()

  await view.apply(HIGH)

  expect(source.selected).toEqual(['high'])
})

test('last apply wins', async () => {
  const { client, source, view } = await started()
  const held = source.hold()
  const first = view.apply(HIGH)
  await flush()
  expect(source.switches).toEqual([['high']])

  // Queued behind the running switch: the newest replaces the one before it
  const second = view.apply(LOW)
  const third = view.apply(HIGH)
  held.resolve()
  await Promise.all([first, second, third])

  expect(source.switches).toEqual([['high'], ['high']])
  expect(source.selected).toEqual(['high'])
  // The replaced choice sent no REQUEST_UPDATE
  expect(client.updates.map((u) => u.priority)).toEqual([64])
})

test('destroy during apply', async () => {
  const { client, source, player, view } = await started()
  const held = source.hold()
  const applying = view.apply(HIGH)
  await flush()
  const sent = client.updates.length

  // The switch is still in flight: destroy does not wait for it, nor does a later apply
  await view.destroy()
  expect(player.destroyed).toBe(true)
  await expect(view.apply(LOW)).resolves.toBeUndefined()
  held.reject(new Error('player destroyed'))
  await expect(applying).resolves.toBeUndefined()

  // A late `client` event (a reconnect) does not follow the client again
  player.emit('client', client)
  client.sendSubscribe(6n, 'high', NAMESPACE)
  client.accept(6n)
  await flush()
  expect(client.updates).toHaveLength(sent)
  expect(source.switches).toEqual([['high']])
})

test('emits client on each client of its player and stops after destroy', async () => {
  const { client, player, view } = await started()
  const seen: unknown[] = []
  view.on('client', (c) => seen.push(c))
  expect(view.client).toBe(client)

  const next = new FakeClient()
  player.connect(next)
  expect(seen).toEqual([next])
  expect(view.client).toBe(next)

  await view.destroy()
  player.connect(new FakeClient())
  expect(seen).toEqual([next])
  expect(player.listeners.get('client')).toEqual([])
})

test('start twice makes one player', async () => {
  const client = new FakeClient()
  const player = new FakePlayer(new FakeSource(client), client)
  const createPlayer = vi.fn(() => player as unknown as MOQtailPlayer)
  const view = new SourceView('cam-1', CATALOG_URL, NAMESPACE, createPlayer)
  const first = view.start()
  expect(view.start()).toBe(first)
  await first
  expect(view.start()).toBe(first)
  expect(createPlayer).toHaveBeenCalledTimes(1)

  const destroyed = new SourceView('cam-2', CATALOG_URL, NAMESPACE, createPlayer)
  await destroyed.destroy()
  await destroyed.start()
  expect(createPlayer).toHaveBeenCalledTimes(1)
})

test('ladder lists renditions with a height', async () => {
  const { view } = await started()

  expect(view.ladder).toEqual([
    { id: 'high', height: 720 },
    { id: 'low', height: 180 },
  ])
})

test('the badge shows the active height and the priority sent', async () => {
  const { player, source, view } = await started()
  const renditions: string[] = []
  view.on('rendition', (id) => renditions.push(id))
  player.emit('playing')
  expect(view.element.badge).toBe('180p · 192')

  await view.apply(HIGH)
  player.emit('renditionchange', source, source.getRenditions()[0])
  await flush()

  expect(renditions).toEqual(['high'])
  expect(view.element.badge).toBe('720p · 64')
})

test('player events set the state', async () => {
  const { player, view } = await started()
  const states: [SourceState, string | undefined][] = []
  view.on('state', (state, detail) => states.push([state, detail]))

  player.emit('playing')
  player.emit('error', new Error('relay gone'))

  expect(states).toEqual([
    ['playing', undefined],
    ['error', 'relay gone'],
  ])
  expect(view.element.state).toBe('error')
})

test('markLeft sets state left and keeps the element', async () => {
  const { player, view } = await started()
  player.emit('playing')

  view.markLeft()
  player.emit('playing')

  expect(view.state).toBe('left')
  expect(view.element.state).toBe('left')
  expect(view.element.isConnected).toBe(true)
})

/** A view started on a fake player under fake timers (the player hands out its client at once). */
async function waiting(client = new FakeClient(), index = 1) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const player = new FakePlayer(new FakeSource(client), client)
  const view = new SourceView(`cam-${index}`, CATALOG_URL, cameraTuple(index), () => player as unknown as MOQtailPlayer)
  const states: SourceState[] = []
  view.on('state', (state) => states.push(state))
  await view.start()
  return { client, player, view, states }
}

/** An incoming stream of `track` in `namespace` opens on `client`: media data, unless it is the catalog. */
const data = (client: FakeClient, track: string, namespace = NAMESPACE, streamId = 1) =>
  client.header({ streamId, at: 0, track: { namespace, name: track } })

test('no playing within FIRST_FRAME_WAIT_MS of subscribing: the view says the publisher left', async () => {
  const { view, states } = await waiting()
  expect(FIRST_FRAME_WAIT_MS).toBe(6000)

  vi.advanceTimersByTime(5999)
  expect(view.state).toBe('loading')
  vi.advanceTimersByTime(1)

  expect(view.state).toBe('left')
  expect(view.element.state).toBe('left')
  expect(view.element.message).toBe('Publisher left')
  expect(states).toEqual(['left'])
})

test('media data at 5 s: the view plays and is never marked left', async () => {
  const { client, player, view, states } = await waiting()

  vi.advanceTimersByTime(5000)
  data(client, 'video')
  player.emit('playing')
  vi.advanceTimersByTime(10_000)

  expect(view.state).toBe('playing')
  expect(states).toEqual(['playing'])
})

test('a catalog alone does not stop the wait', async () => {
  const { player, view, states } = await waiting()

  vi.advanceTimersByTime(1000)
  player.emit('catalog')
  vi.advanceTimersByTime(5000)

  expect(view.state).toBe('left')
  expect(states).toEqual(['left'])
})

test('publisher left by the wait, then playing: the view recovers', async () => {
  const { player, view, states } = await waiting()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)
  expect(view.state).toBe('left')

  player.emit('playing')

  expect(view.state).toBe('playing')
  expect(view.element.state).toBe('playing')
  expect(states).toEqual(['left', 'playing'])
})

test('an error after the silent wait shows error', async () => {
  const { player, view } = await waiting()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)
  expect(view.state).toBe('left')

  player.emit('error', new Error('No catalog within 10000 ms'))

  expect(view.state).toBe('error')
  expect(view.element.message).toBe('No catalog within 10000 ms')
})

test('the first media data of the client plays a view left by the wait', async () => {
  const { client, view, states } = await waiting()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  data(client, 'video')

  expect(view.state).toBe('playing')
  expect(states).toEqual(['left', 'playing'])
})

test('a reconnect with no media marks the view left again', async () => {
  const { client, player, view } = await waiting()
  data(client, 'video')
  player.emit('playing')
  expect(view.state).toBe('playing')

  player.connect(new FakeClient())
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('left')
  expect(view.element.message).toBe('Publisher left')
})

test('a playing after a reconnect does not stop the wait', async () => {
  const { client, player, view } = await waiting()
  data(client, 'video')
  player.emit('playing')

  // On `reconnected` the player emits the new client, then `playing` again as it resumes
  player.connect(new FakeClient())
  player.emit('playing')
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('left')
})

test('media data of the new client keeps the view playing', async () => {
  const { client, player, view } = await waiting()
  data(client, 'video')
  player.emit('playing')

  const next = new FakeClient()
  player.connect(next)
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS - 1)
  data(next, 'video')
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('playing')
})

test('catalog data alone does not stop the wait', async () => {
  const { client, view, states } = await waiting()

  vi.advanceTimersByTime(1000)
  data(client, 'catalog')
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS - 1000)

  expect(view.state).toBe('left')
  expect(states).toEqual(['left'])
})

test('markLeft is final', async () => {
  const { client, player, view, states } = await waiting()

  view.markLeft()
  player.emit('playing')
  player.emit('error', new Error('relay gone'))
  data(client, 'video')
  player.connect(new FakeClient())
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('left')
  expect(view.element.message).toBe('Publisher left')
  expect(states).toEqual(['left'])
})

test('the wait does not replace an error', async () => {
  const { player, view } = await waiting()

  player.emit('error', new Error('relay gone'))
  player.connect(new FakeClient())
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('error')
  expect(view.element.message).toBe('relay gone')
})

test('markLeft is final: a later playing does not bring the view back', async () => {
  const { player, view } = await waiting()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  view.markLeft()
  player.emit('playing')

  expect(view.state).toBe('left')
})

test('an error before the wait stays an error', async () => {
  const { player, view } = await waiting()

  player.emit('error', new Error('relay gone'))
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('error')
})

test('destroy stops the wait', async () => {
  const { view, states } = await waiting()

  await view.destroy()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(view.state).toBe('loading')
  expect(states).toEqual([])
})

test("another source's media on the shared client does not stop a view's wait", async () => {
  const shared = new FakeClient()
  const a = await waiting(shared, 1)
  const b = await waiting(shared, 2)

  // Every publisher uses the same track names: only the namespace tells the sources apart
  data(shared, 'low', cameraTuple(1))
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  expect(a.view.state).toBe('playing')
  expect(b.view.state).toBe('left')
  expect(b.view.element.message).toBe('Publisher left')
})

test('an error view stays in error after media data and playing', async () => {
  const { client, player, view, states } = await waiting()
  player.emit('error', new Error('relay gone'))

  data(client, 'video')
  player.emit('playing')

  expect(view.state).toBe('error')
  expect(view.element.message).toBe('relay gone')
  expect(states).toEqual(['error'])
})

test('markLeft after the silent wait emits left once', async () => {
  const { view, states } = await waiting()
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  view.markLeft()

  expect(view.state).toBe('left')
  expect(view.element.message).toBe('Publisher left')
  expect(states).toEqual(['left'])
})

test('destroy stops following data', async () => {
  const { client, player, view, states } = await waiting()
  const following = player.listeners.get('client')?.length ?? 0

  await view.destroy()
  data(client, 'video')
  vi.advanceTimersByTime(FIRST_FRAME_WAIT_MS)

  // The `client` listeners of the data follower and of the view are gone
  expect(player.listeners.get('client')).toHaveLength(following - 2)
  expect(view.state).toBe('loading')
  expect(states).toEqual([])
})
