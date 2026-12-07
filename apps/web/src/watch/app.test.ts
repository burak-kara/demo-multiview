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

import { Tuple } from 'moqtail/model'
import { Emitter } from 'moqtail/util'
import { beforeEach, expect, test, vi } from 'vitest'
import { EMPTY_TEXT, MultiviewApp, offerText, type AppConfig, type ViewHandle } from './app'
import { type DirectoryClient, type DiscoveryClient, SourceDirectory } from './discovery'
import type { MultiviewPlayer } from './elements/multiview_player'
import './elements/multiview_player'
import './elements/multiview_view'
import { preset, type Rect } from './grid'
import { layoutKey } from './layout_store'
import type { Choice } from './ladder'
import type { SourceState, SourceView, SourceViewEvents } from './source_view'
import { cameraTuple, FakeClient } from './testing'
import { TimelineModel } from './timeline_model'
import './elements/multiview_timeline'
import './elements/multiview_wire_log'
import { WireLog } from './wire_log'

/** Typecheck: the real view satisfies what the app uses. */
const _realView = (view: SourceView): ViewHandle => view
void _realView

const HIGH: Choice = { id: 'high', rank: 0, priority: 64 }
const LOW: Choice = { id: 'low', rank: 1, priority: 192 }
const SIX = ['cam-1', 'cam-2', 'cam-3', 'cam-4', 'cam-5', 'cam-6']
const KEY = layoutKey('multiview')

/** Saves `entries` as an earlier visit would have; returns the stored text. */
function seed(entries: [string, Rect][]): string {
  const text = JSON.stringify(entries)
  localStorage.setItem(KEY, text)
  return text
}

/** The part of a player that the app reads: the `client` event and the client it holds. */
type FakePlayerEvents = { client: (client: DirectoryClient) => void }

class FakePlayer extends Emitter<FakePlayerEvents> {
  client: DirectoryClient | undefined
  /** How many listeners are on the player now. */
  listeners = 0

  override on<K extends keyof FakePlayerEvents>(event: K, listener: FakePlayerEvents[K]): void {
    this.listeners += 1
    super.on(event, listener)
  }

  override off<K extends keyof FakePlayerEvents>(event: K, listener: FakePlayerEvents[K]): void {
    this.listeners -= 1
    super.off(event, listener)
  }

  /** The player connects: it holds `client` and emits it. */
  connect(client: DirectoryClient): void {
    this.client = client
    this.emit('client', client)
  }
}

/** A source view with a fixed ladder that records what the app asks of it. */
class FakeView implements ViewHandle {
  readonly element = document.createElement('multiview-view')
  readonly player = new FakePlayer()
  readonly ladder = [
    { id: 'high', height: 720 },
    { id: 'low', height: 180 },
  ]
  readonly applied: Choice[] = []
  readonly #events = new Emitter<SourceViewEvents>()
  state: SourceState = 'loading'
  left = false
  destroyed = false

  constructor(readonly sourceId: string) {
    this.element.label = sourceId
  }

  /** How many listeners are on the view now. */
  listeners = 0

  on<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.listeners += 1
    this.#events.on(event, listener)
  }

  off<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.listeners -= 1
    this.#events.off(event, listener)
  }

  /** What `start` returns; a test sets a pending promise for a view that is still starting. */
  started: Promise<void> = Promise.resolve()

  start(): Promise<void> {
    return this.started
  }

  apply(choice: Choice): Promise<void> {
    this.applied.push(choice)
    return Promise.resolve()
  }

  markLeft(): void {
    this.left = true
    this.state = 'left'
  }

  destroy(): Promise<void> {
    this.destroyed = true
    return Promise.resolve()
  }

  fail(message: string): void {
    this.state = 'error'
    this.#events.emit('state', 'error', message)
  }

  priorityUpdated(requestId: bigint, priority: number): void {
    this.#events.emit('priorityupdate', requestId, priority)
  }

  switched(renditionId: string): void {
    this.#events.emit('rendition', renditionId)
  }
}

/** An app on a real player and directory, with fake views and a settable clock. */
function rig(
  sources: string[],
  options: {
    pending?: boolean
    admit?: (sourceId: string) => boolean
    announced?: AppConfig['announced']
    connect?: () => Promise<DiscoveryClient>
  } = {},
) {
  const player = document.createElement('multiview-player')
  document.body.append(player)
  const directory = new SourceDirectory(Tuple.fromUtf8Path('multiview'))
  const created: FakeView[] = []
  const createView = vi.fn((sourceId: string) => {
    const view = new FakeView(sourceId)
    if (options.pending) view.started = new Promise<void>(() => {})
    created.push(view)
    return view
  })
  const timeline = document.createElement('multiview-timeline')
  document.body.append(timeline)
  const model = new TimelineModel({ timeOrigin: 0 })
  const wireLog = document.createElement('multiview-wire-log')
  document.body.append(wireLog)
  const log = new WireLog()
  wireLog.log = log
  const sessions: number[] = []
  const clock = { now: 0 }
  const config = {
    prefix: 'multiview',
    sources,
    ...(options.announced && { announced: options.announced }),
  }
  const app = new MultiviewApp(config, {
    player,
    directory,
    model,
    timeline,
    log,
    wireLog,
    showSessions: (count) => sessions.push(count),
    storage: localStorage,
    createView,
    now: () => clock.now,
    ...(options.admit && { admit: options.admit }),
    ...(options.connect && { connect: options.connect }),
  })
  /** The latest view made for `sourceId`. */
  const view = (sourceId: string): FakeView => {
    const found = created.findLast((v) => v.sourceId === sourceId)
    if (!found) throw new Error(`no view for ${sourceId}`)
    return found
  }
  return { app, player, directory, model, timeline, log, wireLog, sessions, created, createView, clock, view }
}

/** Lets pending promises and the directory's subscription settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
/** Every event the app's feeds and the directory listen to on a client. */
const DISCOVERY_EVENTS = [
  'messagesent',
  'messagereceived',
  'sessionterminated',
  'dataevent',
  'peerpublishdone',
  'peernamespace',
  'peernamespacedone',
] as const
/** Lets settled requests' callbacks run, without a timer (for tests on fake timers). */
const settleRequests = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const ids = (player: MultiviewPlayer) => [...player.querySelectorAll('multiview-view')].map((v) => v.label)

beforeEach(() => {
  localStorage.clear()
  document.body.replaceChildren()
})

test('start shows the named sources in the preset and applies their choices', async () => {
  const { app, player, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  expect(app.layout).toEqual(
    new Map([
      ['cam-1', { x: 0, y: 0, w: 6, h: 6 }],
      ['cam-2', { x: 6, y: 0, w: 6, h: 6 }],
    ]),
  )
  expect(ids(player)).toEqual(['cam-1', 'cam-2'])
  expect(view('cam-1').applied).toEqual([HIGH])
  expect(view('cam-2').applied).toEqual([HIGH])
  expect(app.touched).toBe(false)
})

test('an overlapping request is accepted and saved', async () => {
  const { app, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  app.request('cam-1', { x: 4, y: 0, w: 6, h: 6 })
  expect(app.layout.get('cam-1')).toEqual({ x: 4, y: 0, w: 6, h: 6 })
  expect(view('cam-1').applied).toEqual([HIGH])
  expect(app.touched).toBe(true)
  const saved = new Map<string, unknown>(JSON.parse(localStorage.getItem(KEY)!))
  expect(saved.get('cam-1')).toEqual({ x: 4, y: 0, w: 6, h: 6 })
})

test('a request outside the grid is refused and changes nothing', async () => {
  const { app, player, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const before = app.layout
  const setLayout = vi.spyOn(player, 'setLayout')
  app.request('cam-1', { x: 8, y: 0, w: 6, h: 6 })
  expect(app.layout).toEqual(before)
  expect(setLayout).toHaveBeenCalledWith(before)
  expect(view('cam-1').applied).toEqual([HIGH])
  expect(app.touched).toBe(false)
})

test('add with no free spot puts a 4×2 view at the least-covered spot', async () => {
  const { app, player } = rig(['cam-1', 'cam-2'])
  await app.start()
  app.add('cam-3')
  expect(app.layout.get('cam-3')).toEqual({ x: 8, y: 4, w: 4, h: 2 })
  expect(ids(player).at(-1)).toBe('cam-3')
})

test('"+" puts a source at its saved place even when a view covers it', async () => {
  seed([
    ['cam-1', { x: 0, y: 0, w: 6, h: 6 }],
    ['cam-2', { x: 2, y: 2, w: 4, h: 2 }],
  ])
  const { app } = rig(['cam-1'])
  await app.start()
  app.add('cam-2')
  expect(app.layout.get('cam-2')).toEqual({ x: 2, y: 2, w: 4, h: 2 })
})

test('a resize that changes the rank applies once; one that keeps it applies nothing', async () => {
  const { app, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  app.request('cam-1', { x: 0, y: 0, w: 4, h: 4 })
  expect(view('cam-1').applied).toEqual([HIGH, LOW])
  app.request('cam-1', { x: 0, y: 0, w: 4, h: 3 })
  expect(view('cam-1').applied).toEqual([HIGH, LOW])
  expect(app.layout.get('cam-1')).toEqual({ x: 0, y: 0, w: 4, h: 3 })
  expect(view('cam-2').applied).toEqual([HIGH])
  expect(app.touched).toBe(true)
})

test('announced sources join until the user changes the layout, then are only listed', async () => {
  const { app, player, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-2')
  client.announce('multiview', 'cam-3')
  await settle()
  expect(app.layout).toEqual(preset(['cam-1', 'cam-2', 'cam-3']))
  // One NAMESPACE at a time: cam-2 first joins as a half, then moves to a 4×2 slot
  expect(view('cam-1').applied).toEqual([HIGH])
  expect(view('cam-2').applied).toEqual([HIGH, LOW])
  expect(view('cam-3').applied).toEqual([LOW])
  expect(app.touched).toBe(false)

  app.request('cam-3', { x: 0, y: 4, w: 4, h: 2 })
  expect(app.touched).toBe(true)
  const setAvailable = vi.spyOn(player, 'setAvailable')
  client.announce('multiview', 'cam-4')
  await settle()
  expect([...app.layout.keys()]).toEqual(['cam-1', 'cam-2', 'cam-3'])
  expect(ids(player)).toEqual(['cam-1', 'cam-2', 'cam-3'])
  expect(setAvailable).toHaveBeenLastCalledWith(['cam-4'], false)
})

test('a source that admit refuses does not join; recheck lets it join once admitted', async () => {
  const live = new Set(['cam-1'])
  const { app, player, view } = rig(['cam-1'], { admit: (id) => live.has(id) })
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  const setAvailable = vi.spyOn(player, 'setAvailable')
  client.announce('multiview', 'cam-1')
  // Withdrawn but still announced by the relay (finding #34), or announced before it is known live
  client.announce('multiview', 'cam-2')
  await settle()
  expect(ids(player)).toEqual(['cam-1'])
  expect(setAvailable).toHaveBeenLastCalledWith([], false)

  // NAMESPACE came first, then the channel went live
  live.add('cam-2')
  app.recheck()
  expect(ids(player)).toEqual(['cam-1', 'cam-2'])
  expect(app.layout).toEqual(preset(['cam-1', 'cam-2']))
})

test('a source admitted before its NAMESPACE joins at once', async () => {
  const { app, player, view } = rig(['cam-1'], { admit: (id) => ['cam-1', 'cam-2'].includes(id) })
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-2')
  await settle()
  expect(ids(player)).toEqual(['cam-1', 'cam-2'])
})

test('once the layout is touched, "+" offers only admitted sources', async () => {
  const live = new Set(['cam-1'])
  const { app, player, view } = rig(['cam-1'], { admit: (id) => live.has(id) })
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  app.request('cam-1', { x: 0, y: 0, w: 6, h: 4 })
  const setAvailable = vi.spyOn(player, 'setAvailable')
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-2')
  await settle()
  expect(setAvailable).toHaveBeenLastCalledWith([], false)

  live.add('cam-2')
  app.recheck()
  expect(setAvailable).toHaveBeenLastCalledWith(['cam-2'], false)
  expect(ids(player)).toEqual(['cam-1'])
})

test('a seventh source is not added and a shown source is not added twice', async () => {
  const six = rig(SIX)
  await six.app.start()
  const client = new FakeClient()
  six.view('cam-1').player.emit('client', client)
  await settle()
  const setAvailable = vi.spyOn(six.player, 'setAvailable')
  for (const id of [...SIX, 'cam-7']) client.announce('multiview', id)
  await settle()
  expect([...six.app.layout.keys()]).toEqual(SIX)
  expect(six.createView).toHaveBeenCalledTimes(6)
  expect(setAvailable).toHaveBeenLastCalledWith(['cam-7'], true)

  document.body.replaceChildren()
  const one = rig(['cam-1'])
  await one.app.start()
  one.directory.emit('change', ['cam-1', 'cam-2', 'cam-2', 'cam-1'], 'update')
  await settle()
  expect(one.createView.mock.calls.map(([id]) => id)).toEqual(['cam-1', 'cam-2'])
  expect(ids(one.player)).toEqual(['cam-1', 'cam-2'])
})

test('NAMESPACE_DONE for a shown source marks it left and keeps it', async () => {
  const { app, player, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const a = new FakeClient()
  view('cam-1').player.emit('client', a)
  await settle()
  a.announce('multiview', 'cam-1')
  a.announce('multiview', 'cam-2')
  a.withdraw('multiview', 'cam-2')
  expect(view('cam-2').left).toBe(true)
  expect(view('cam-1').left).toBe(false)
  expect([...app.layout.keys()]).toEqual(['cam-1', 'cam-2'])
  expect(ids(player)).toEqual(['cam-1', 'cam-2'])
})

test('a reset does not mark shown views left', async () => {
  const { app, directory, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const a = new FakeClient()
  view('cam-1').player.emit('client', a)
  await settle()
  a.announce('multiview', 'cam-1')
  a.announce('multiview', 'cam-2')

  // A new client starts the list again from empty: that is no NAMESPACE_DONE
  await directory.attach(new FakeClient())

  expect(view('cam-1').left).toBe(false)
  expect(view('cam-2').left).toBe(false)
})

test('the switch delay runs from the request to the matching rendition event', async () => {
  const { app, player, view, clock } = rig(['cam-1', 'cam-2'])
  await app.start()
  const setSwitchDelay = vi.spyOn(player, 'setSwitchDelay')
  app.request('cam-2', { x: 6, y: 0, w: 6, h: 2 })
  clock.now = 1000
  app.request('cam-2', { x: 6, y: 0, w: 6, h: 6 })
  expect(view('cam-2').applied).toEqual([HIGH, LOW, HIGH])
  clock.now = 1500
  view('cam-2').switched('low')
  view('cam-1').switched('high')
  expect(setSwitchDelay).not.toHaveBeenCalled()
  clock.now = 2210
  view('cam-2').switched('high')
  view('cam-2').switched('high')
  expect(setSwitchDelay).toHaveBeenCalledTimes(1)
  expect(setSwitchDelay).toHaveBeenCalledWith(1210, 720)
})

test('the directory follows the shared client: once per instance', async () => {
  const { app, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const a = new FakeClient()
  const b = new FakeClient()
  // Every player emits the one shared client, in the same tick
  view('cam-1').player.emit('client', a)
  view('cam-2').player.emit('client', a)
  view('cam-1').player.emit('client', a)
  await settle()
  expect(a.namespacePrefixes).toEqual(['/multiview'])

  view('cam-2').player.emit('client', b)
  await settle()
  expect(b.namespacePrefixes).toEqual(['/multiview'])
  expect(a.cancelCount).toBe(1)
})

test('when every view fails, the error shows and retry recreates the views', async () => {
  const { app, player, view, createView } = rig(['cam-1', 'cam-2'])
  await app.start()
  const setError = vi.spyOn(player, 'setError')
  const [first, second] = [view('cam-1'), view('cam-2')]
  first.fail('session lost')
  expect(setError).not.toHaveBeenCalled()
  second.fail('timeout')
  expect(setError).toHaveBeenLastCalledWith('session lost')

  const before = app.layout
  player.dispatchEvent(new CustomEvent('retryrequest', { bubbles: true }))
  await settle()
  expect(createView.mock.calls.map(([id]) => id)).toEqual(['cam-1', 'cam-2', 'cam-1', 'cam-2'])
  expect(first.destroyed && second.destroyed).toBe(true)
  expect(app.layout).toEqual(before)
  expect(setError).toHaveBeenLastCalledWith(undefined)
  expect(view('cam-1')).not.toBe(first)
  expect(view('cam-1').applied).toEqual([HIGH])
  expect(ids(player)).toEqual(['cam-1', 'cam-2'])
})

test('add places at the first free spot; removing the last view still offers its source', async () => {
  const { app, player, directory, view } = rig(['cam-1'])
  await app.start()
  directory.emit('change', ['cam-1'], 'update')
  app.request('cam-1', { x: 0, y: 0, w: 8, h: 4 })
  app.add('cam-9')
  expect(app.layout.get('cam-9')).toEqual<Rect>({ x: 8, y: 0, w: 4, h: 2 })
  await settle()
  expect(view('cam-9').applied).toEqual([LOW])

  const setAvailable = vi.spyOn(player, 'setAvailable')
  app.remove('cam-9')
  app.remove('cam-1')
  expect(view('cam-1').destroyed).toBe(true)
  expect(app.layout.size).toBe(0)
  expect(ids(player)).toEqual([])
  expect(setAvailable).toHaveBeenLastCalledWith(['cam-1'], false)
})

test('removing the last view shows the empty state when no source is announced', async () => {
  const { app, player } = rig(['cam-1'])
  await app.start()
  const setEmpty = vi.spyOn(player, 'setEmpty')
  app.remove('cam-1')
  expect(setEmpty).toHaveBeenLastCalledWith(EMPTY_TEXT)
})

test('removing the last view says how many announced sources "+" offers', async () => {
  const { app, player, directory } = rig(['cam-1'])
  await app.start()
  directory.emit('change', ['cam-1'], 'update')
  const setEmpty = vi.spyOn(player, 'setEmpty')
  app.remove('cam-1')
  expect(setEmpty).toHaveBeenLastCalledWith(offerText(1))
})

test('start restores the saved layout and leaves the saved rects as they are', async () => {
  const saved = seed([
    ['cam-1', { x: 0, y: 0, w: 4, h: 2 }],
    ['cam-2', { x: 4, y: 0, w: 4, h: 2 }],
    ['cam-3', { x: 8, y: 0, w: 4, h: 2 }],
  ])
  const { app, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  expect([...app.layout]).toEqual([
    ['cam-1', { x: 0, y: 0, w: 4, h: 2 }],
    ['cam-2', { x: 4, y: 0, w: 4, h: 2 }],
  ])
  expect(view('cam-1').applied).toEqual([LOW])
  expect(localStorage.getItem(KEY)).toBe(saved)
})

test('a page opened without sources leaves the saved layout intact', async () => {
  const saved = seed([['cam-1', { x: 0, y: 0, w: 4, h: 2 }]])
  const { app } = rig([])
  await app.start()
  expect(localStorage.getItem(KEY)).toBe(saved)
})

test('a layout the user did not make is not saved; reset applies and saves the preset', async () => {
  const { app, player, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-2')
  await settle()
  expect(localStorage.getItem(KEY)).toBeNull()

  app.request('cam-2', { x: 6, y: 0, w: 6, h: 2 })
  player.dispatchEvent(new CustomEvent('resetrequest', { bubbles: true }))
  expect([...app.layout]).toEqual([...preset(['cam-1', 'cam-2'])])
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([...preset(['cam-1', 'cam-2'])])
})

test('a restored layout counts as touched: announced sources without a saved place are only listed', async () => {
  seed([['cam-1', { x: 0, y: 0, w: 6, h: 6 }]])
  const { app, player, view } = rig(['cam-1'])
  await app.start()
  expect(app.touched).toBe(true)
  const setAvailable = vi.spyOn(player, 'setAvailable')
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-2')
  await settle()
  expect([...app.layout.keys()]).toEqual(['cam-1'])
  expect(setAvailable).toHaveBeenLastCalledWith(['cam-2'], false)
})

test('announced sources with a saved place come back at it', async () => {
  seed([
    ['cam-1', { x: 0, y: 0, w: 4, h: 2 }],
    ['cam-2', { x: 4, y: 3, w: 4, h: 3 }],
    ['cam-3', { x: 8, y: 0, w: 4, h: 2 }],
  ])
  const { app, player, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-2')
  client.announce('multiview', 'cam-3')
  await settle()
  expect(app.layout.get('cam-1')).toEqual({ x: 0, y: 0, w: 4, h: 2 })
  expect(app.layout.get('cam-2')).toEqual({ x: 4, y: 3, w: 4, h: 3 })
  expect(app.layout.get('cam-3')).toEqual({ x: 8, y: 0, w: 4, h: 2 })
  expect(ids(player)).toEqual(['cam-1', 'cam-2', 'cam-3'])
})

test('an announced source takes its saved place even when a view covers it', async () => {
  seed([
    ['cam-1', { x: 0, y: 0, w: 6, h: 6 }],
    ['cam-2', { x: 2, y: 2, w: 4, h: 2 }],
  ])
  const { app, player, view } = rig(['cam-1'])
  await app.start()
  const setAvailable = vi.spyOn(player, 'setAvailable')
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-2')
  await settle()
  expect([...app.layout.keys()]).toEqual(['cam-1', 'cam-2'])
  expect(app.layout.get('cam-2')).toEqual({ x: 2, y: 2, w: 4, h: 2 })
  expect(setAvailable).toHaveBeenLastCalledWith([], false)
})

test('"+" puts a source back at its saved place', async () => {
  seed([
    ['cam-1', { x: 0, y: 0, w: 4, h: 2 }],
    ['cam-2', { x: 6, y: 3, w: 4, h: 3 }],
  ])
  const { app } = rig(['cam-1'])
  await app.start()
  app.add('cam-2')
  expect(app.layout.get('cam-2')).toEqual({ x: 6, y: 3, w: 4, h: 3 })
})

test('the preset orders the linked sources first, then the others by id', async () => {
  const { app, view } = rig(['cam-4'])
  await app.start()
  const client = new FakeClient()
  view('cam-4').player.emit('client', client)
  await settle()
  client.announce('multiview', 'cam-3')
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-2')
  await settle()
  expect([...app.layout]).toEqual([...preset(['cam-4', 'cam-1', 'cam-2', 'cam-3'])])
  expect(app.layout.get('cam-1')).toEqual({ x: 8, y: 0, w: 4, h: 2 })
})

const lanes = (model: TimelineModel) => model.lanes(performance.now())

test('the timeline follows the shared client once, and a new client replaces it', async () => {
  const { app, model, view } = rig(['cam-1'])
  await app.start()
  const first = new FakeClient()
  view('cam-1').player.emit('client', first)
  view('cam-1').player.emit('client', first)
  first.header({ streamId: 1, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(lanes(model).map((lane) => lane.key)).toEqual(['cam-1/high'])
  expect(lanes(model)[0]?.bars).toHaveLength(1)

  const second = new FakeClient()
  view('cam-1').player.emit('client', second)
  first.header({ streamId: 2, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(lanes(model)[0]?.bars).toHaveLength(1)
  second.header({ streamId: 3, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(lanes(model)[0]?.bars).toHaveLength(2)
})

/** Reads the lanes far in the future, so every lane lapses and the next event revives its lane. */
const prune = (model: TimelineModel) => model.lanes(performance.now() + 100_000)

test('a revived lane gets the rank and tier of its track', async () => {
  const { app, model, view } = rig(['cam-1', 'cam-2', 'cam-3'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  client.subscribe(1n, 'low', cameraTuple(3))
  client.subscribe(2n, 'high', cameraTuple(1))
  // Both lanes lapse; their next events make them again
  prune(model)
  client.subscribe(3n, 'low', cameraTuple(3))
  client.subscribe(4n, 'high', cameraTuple(1))
  const byKey = new Map(lanes(model).map((lane) => [lane.key, lane]))
  expect(byKey.get('cam-3/low')).toMatchObject({ rank: 1, tier: 'low' })
  expect(byKey.get('cam-1/high')).toMatchObject({ rank: 0, tier: 'high' })
})

test('every track of the ladder is described, not only the chosen one', async () => {
  const { app, model, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  // cam-1 shows `high`; its `low` track was never chosen
  client.subscribe(1n, 'low', cameraTuple(1))
  expect(lanes(model).find((lane) => lane.key === 'cam-1/low')).toMatchObject({ rank: 1, tier: 'low' })
})

test('an old track keeps its description after a switch', async () => {
  const { app, model, view } = rig(['cam-1', 'cam-2'])
  await app.start()
  const client = new FakeClient()
  view('cam-2').player.emit('client', client)
  app.request('cam-2', { x: 6, y: 0, w: 6, h: 2 })
  app.request('cam-2', { x: 6, y: 0, w: 6, h: 6 })
  client.subscribe(1n, 'low', cameraTuple(2))
  prune(model)
  client.subscribe(2n, 'low', cameraTuple(2))
  expect(lanes(model).find((lane) => lane.key === 'cam-2/low')).toMatchObject({ rank: 1, tier: 'low' })
})

test('a REQUEST_UPDATE of a view puts a marker on the lane of its SUBSCRIBE', async () => {
  const { app, model, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  client.subscribe(7n, 'high', cameraTuple(1))
  view('cam-1').priorityUpdated(7n, 64)
  const lane = lanes(model).find((l) => l.key === 'cam-1/high')
  expect(lane?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE', 'REQUEST_UPDATE 64'])
})

test('hovering a view highlights its source in the timeline; leaving clears it', async () => {
  const { app, player, timeline } = rig(['cam-1', 'cam-2'])
  await app.start()
  const second = [...player.querySelectorAll('multiview-view')][1]!
  second.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
  player.dispatchEvent(new Event('pointerleave'))
  expect(timeline.highlighted).toBeUndefined()
})

test('selecting a view highlights its source in the timeline; hovering wins while it lasts', async () => {
  const { app, player, timeline } = rig(['cam-1', 'cam-2'])
  await app.start()
  player.select('cam-1')
  expect(timeline.highlighted).toBe('cam-1')
  const second = [...player.querySelectorAll('multiview-view')][1]!
  second.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
  player.dispatchEvent(new Event('pointerleave'))
  expect(timeline.highlighted).toBe('cam-1')
  player.select(undefined)
  expect(timeline.highlighted).toBeUndefined()
})

test('hovering a lane highlights its view', async () => {
  const { app, player, timeline } = rig(['cam-1', 'cam-2'])
  await app.start()
  const views = [...player.querySelectorAll('multiview-view')]
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, true])
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: undefined } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, false])
})

test('removing the hovered view clears the timeline highlight', async () => {
  const { app, player, timeline } = rig(['cam-1', 'cam-2'])
  await app.start()
  const first = player.querySelector('multiview-view')!
  first.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-1')
  app.remove('cam-1')
  expect(timeline.highlighted).toBeUndefined()
})

test('hovering a lane highlights its source in the timeline, falling back to the selection', async () => {
  const { app, player, timeline } = rig(['cam-1', 'cam-2'])
  await app.start()
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(timeline.highlighted).toBe('cam-2')
  player.select('cam-1')
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: undefined } }))
  expect(timeline.highlighted).toBe('cam-1')
})

test('the wire log follows the shared client once, and a new client replaces it', async () => {
  const { app, log, view } = rig(['cam-1'])
  await app.start()
  const first = new FakeClient()
  view('cam-1').player.connect(first)
  view('cam-1').player.connect(first)
  expect(log.rows().filter((row) => row.type === 'SESSION')).toHaveLength(1)
  view('cam-1').player.connect(new FakeClient())
  expect(log.rows().filter((row) => row.type === 'SESSION')).toHaveLength(2)
})

test('a REQUEST_UPDATE the view reports names its source in the wire log', async () => {
  const { app, log, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.connect(client)
  client.subscribe(7n, 'high', cameraTuple(1), 64)
  client.emit('messagesent', { kind: 'requestUpdate', requestId: 9n, parameters: { subscriberPriority: 64 } } as never)
  view('cam-1').priorityUpdated(7n, 64)
  expect(log.rows().find((row) => row.type === 'REQUEST_UPDATE')?.sourceId).toBe('cam-1')
})

test('a subscription the wire log sees end also ends its lane in the timeline', async () => {
  vi.useFakeTimers()
  try {
    const { app, model, view, clock } = rig(['cam-1'])
    await app.start()
    const client = new FakeClient()
    view('cam-1').player.connect(client)
    clock.now = 4321
    client.subscribe(7n, 'high', cameraTuple(1))
    client.request(7n).resolve({ kind: 'subscribeOk', trackAlias: 107n, parameters: {}, trackProperties: [] })
    client.accept(7n)
    client.header({ streamId: 1, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
    await settleRequests()
    client.request(7n).finish()
    await settleRequests()
    const lane = lanes(model).find((l) => l.key === 'cam-1/high')
    expect(lane?.markers.map((marker) => marker.label)).toContain('ENDED')
    expect(lane?.endedAt).toBe(clock.now)
  } finally {
    vi.useRealTimers()
  }
})

test('a local session close adds no SUBSCRIPTION ENDED note and no lane end', async () => {
  vi.useFakeTimers()
  try {
    const { app, log, model, view } = rig(['cam-1'])
    await app.start()
    const client = new FakeClient()
    view('cam-1').player.connect(client)
    client.subscribe(7n, 'high', cameraTuple(1))
    client.request(7n).resolve({ kind: 'subscribeOk', trackAlias: 107n, parameters: {}, trackProperties: [] })
    client.accept(7n)
    client.header({ streamId: 1, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
    await settleRequests()
    // closeSession finishes every request, then emits sessionterminated, in the same task
    client.request(7n).finish()
    client.terminate()
    await settleRequests()
    const lane = lanes(model).find((l) => l.key === 'cam-1/high')
    expect(lane?.endedAt).toBeUndefined()
    expect(lane?.markers.map((marker) => marker.label)).not.toContain('ENDED')
    expect(log.rows().map((row) => row.type)).not.toContain('SUBSCRIPTION ENDED')
  } finally {
    vi.useRealTimers()
  }
})

test('a subscription the publisher ended keeps its PUBLISH_DONE end, with no ENDED marker', async () => {
  vi.useFakeTimers()
  try {
    const { app, log, model, view, clock } = rig(['cam-1'])
    await app.start()
    const client = new FakeClient()
    view('cam-1').player.connect(client)
    client.subscribe(7n, 'high', cameraTuple(1))
    client.request(7n).resolve({ kind: 'subscribeOk', trackAlias: 107n, parameters: {}, trackProperties: [] })
    client.accept(7n)
    client.header({ streamId: 1, at: performance.now(), track: { namespace: cameraTuple(1), name: 'high' } })
    client.emit(
      'peerpublishdone',
      { kind: 'publishDone', statusCode: 0, streamCount: 0n, errorReason: '' } as never,
      7n,
    )
    const done = lanes(model).find((l) => l.key === 'cam-1/high')?.endedAt
    expect(done).toBeDefined()
    clock.now = 99_999
    client.request(7n).finish()
    await settleRequests()
    const lane = lanes(model).find((l) => l.key === 'cam-1/high')
    expect(log.rows().at(-1)?.text).toBe('cam-1/high · PUBLISH_DONE (publisher)')
    expect(lane?.endedAt).toBe(done)
    expect(lane?.markers.map((marker) => marker.label)).not.toContain('ENDED')
  } finally {
    vi.useRealTimers()
  }
})

test('hovering a view or selecting one highlights its rows in the wire log', async () => {
  const { app, player, wireLog } = rig(['cam-1', 'cam-2'])
  await app.start()
  player.select('cam-1')
  expect(wireLog.selected).toBe('cam-1')
  const spy = vi.spyOn(wireLog, 'highlight')
  const second = [...player.querySelectorAll('multiview-view')][1]!
  second.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(spy).toHaveBeenLastCalledWith('cam-2')
  player.dispatchEvent(new Event('pointerleave'))
  expect(spy).toHaveBeenLastCalledWith('cam-1')
  player.select(undefined)
  expect(wireLog.selected).toBeUndefined()
})

test('hovering a log row highlights its view and its lanes, leaving clears them', async () => {
  const { app, player, timeline, wireLog } = rig(['cam-1', 'cam-2'])
  await app.start()
  const views = [...player.querySelectorAll('multiview-view')]
  wireLog.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, true])
  expect(timeline.highlighted).toBe('cam-2')
  wireLog.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: undefined } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, false])
  expect(timeline.highlighted).toBeUndefined()
})

test('hovering a lane highlights its rows in the wire log', async () => {
  const { app, timeline, wireLog } = rig(['cam-1', 'cam-2'])
  await app.start()
  const spy = vi.spyOn(wireLog, 'highlight')
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(spy).toHaveBeenLastCalledWith('cam-2')
})

test('pausing the wire log pauses the log and the timeline, and resuming resumes both', async () => {
  const { app, timeline, wireLog, log } = rig(['cam-1'])
  await app.start()
  wireLog.dispatchEvent(new CustomEvent('pausechange', { detail: { paused: true } }))
  expect(log.paused).toBe(true)
  expect(timeline.paused).toBe(true)
  expect(wireLog.querySelector('button.pause')?.textContent).toBe('resume')
  wireLog.dispatchEvent(new CustomEvent('pausechange', { detail: { paused: false } }))
  expect(log.paused).toBe(false)
  expect(timeline.paused).toBe(false)
})

test('the header counts the distinct sessions of the shown views', async () => {
  const { app, view, sessions } = rig(['cam-1', 'cam-2'])
  await app.start()
  expect(sessions.at(-1)).toBe(0)
  const shared = new FakeClient()
  view('cam-1').player.connect(shared)
  expect(sessions.at(-1)).toBe(1)
  view('cam-2').player.connect(shared)
  expect(sessions.at(-1)).toBe(1)
  view('cam-2').player.connect(new FakeClient())
  expect(sessions.at(-1)).toBe(2)
  app.remove('cam-2')
  expect(sessions.at(-1)).toBe(1)
})

test('unmount during start destroys every view', async () => {
  const { app, directory, created, createView } = rig(['cam-1', 'cam-2'], { pending: true })
  void app.start()
  await app.stop()
  expect(created.map((view) => view.destroyed)).toEqual([true, true])

  // A later directory change adds no view
  const client = new FakeClient()
  await directory.attach(client)
  client.announce('multiview', 'cam-3')
  await settle()
  expect(createView).toHaveBeenCalledTimes(2)
})

test('after stop, a client or a player request does nothing', async () => {
  const { app, player, view, createView, log } = rig(['cam-1'])
  await app.start()
  await app.stop()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  player.dispatchEvent(new CustomEvent('addrequest', { detail: { sourceId: 'cam-2' } }))
  player.dispatchEvent(new CustomEvent('resetrequest'))
  app.add('cam-3')
  app.reset()
  await settle()
  expect(client.namespacePrefixes).toEqual([])
  expect(createView).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem(KEY)).toBeNull()
  expect(log.rows()).toEqual([])
})

test('stop detaches the directory and both feeds from the client', async () => {
  const { app, view, log } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  const rows = log.rows().length
  await app.stop()
  expect(client.cancelCount).toBe(1)
  client.subscribe(9n, 'high', cameraTuple(1))
  expect(log.rows()).toHaveLength(rows)
})

test('stop in the tick of the first client leaves no namespace subscription', async () => {
  const { app, view } = rig(['cam-1'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await app.stop()
  await settle()
  expect(client.cancelCount).toBe(client.namespacePrefixes.length)
})

test('stop is idempotent, and start after stop does nothing', async () => {
  const { app, createView } = rig(['cam-1'])
  await app.start()
  const stopping = app.stop()
  expect(app.stop()).toBe(stopping)
  await stopping
  await app.start()
  expect(createView).toHaveBeenCalledTimes(1)

  const early = rig(['cam-2'])
  await early.app.stop()
  await early.app.start()
  expect(early.createView).not.toHaveBeenCalled()
})

test('after stop, no listener of the app is left on a view or its player, and emitting calls none', async () => {
  const { app, view, sessions, model } = rig(['cam-1', 'cam-2'])
  await app.start()
  const client = new FakeClient()
  view('cam-1').player.emit('client', client)
  await settle()
  await app.stop()
  for (const id of ['cam-1', 'cam-2']) {
    expect(view(id).listeners).toBe(0)
    expect(view(id).player.listeners).toBe(0)
  }
  const describe = vi.spyOn(model, 'describe')
  const count = sessions.length
  view('cam-1').fail('late')
  view('cam-1').switched('low')
  view('cam-1').priorityUpdated(1n, 64)
  view('cam-2').player.emit('client', new FakeClient())
  expect(sessions).toHaveLength(count)
  expect(describe).not.toHaveBeenCalled()
})

test('a client event after stop attaches nothing', async () => {
  const { app, view, sessions } = rig(['cam-1'])
  await app.start()
  const player = view('cam-1').player
  await app.stop()
  const count = sessions.length
  const client = new FakeClient()
  // The player still connects after the app stopped: nothing of the app follows it
  player.connect(client)
  await settle()
  expect(client.namespacePrefixes).toEqual([])
  expect(sessions).toHaveLength(count)
})

test('a removed or retried view keeps no listener of the app', async () => {
  const { app, view, created, player } = rig(['cam-1', 'cam-2'])
  await app.start()
  const removed = view('cam-2')
  app.remove('cam-2')
  expect(removed.listeners).toBe(0)
  expect(removed.player.listeners).toBe(0)
  const client = new FakeClient()
  removed.player.connect(client)
  await settle()
  expect(client.namespacePrefixes).toEqual([])

  const failed = view('cam-1')
  failed.fail('down')
  player.dispatchEvent(new CustomEvent('retryrequest'))
  expect(created.at(-1)).not.toBe(failed)
  expect(failed.listeners).toBe(0)
  expect(failed.player.listeners).toBe(0)
})

/** A discovery session that the test opens when it likes: `open` hands over a new client. */
function discoverySessions() {
  const opened: FakeClient[] = []
  const waiting: ((client: FakeClient) => void)[] = []
  const connect = vi.fn(() => new Promise<DiscoveryClient>((resolve) => waiting.push(resolve)))
  const open = async (): Promise<FakeClient> => {
    const client = new FakeClient()
    opened.push(client)
    waiting.shift()?.(client)
    await settle()
    return client
  }
  return { connect, open, opened }
}

test('offer: announced sources are only offered by "+", and the empty player counts them', async () => {
  const { app, player, directory } = rig([], { announced: 'offer' })
  const setAvailable = vi.spyOn(player, 'setAvailable')
  const setEmpty = vi.spyOn(player, 'setEmpty')
  await app.start()
  directory.emit('change', ['news', 'quiz'], 'update')
  expect(ids(player)).toEqual([])
  expect(setAvailable).toHaveBeenLastCalledWith(['news', 'quiz'], false)
  expect(setEmpty).toHaveBeenLastCalledWith(offerText(2))

  app.add('news')
  directory.emit('change', ['news', 'quiz', 'talk'], 'update')
  expect(ids(player)).toEqual(['news'])
  expect(setAvailable).toHaveBeenLastCalledWith(['quiz', 'talk'], false)
})

test('with no view, discovery runs on a session of its own, which the header counts', async () => {
  const { connect, open } = discoverySessions()
  const { app, player, sessions } = rig([], { announced: 'offer', connect })
  await app.start()
  expect(connect).toHaveBeenCalledTimes(1)
  expect(sessions).not.toContain(1)

  const discovery = await open()
  expect(discovery.namespacePrefixes).toEqual(['/multiview'])
  expect(sessions.at(-1)).toBe(1)
  discovery.announce('multiview', 'news')
  expect(player.querySelector('.add-option')?.textContent).toBe('news')
})

test('a view does not open a discovery session', async () => {
  const { connect } = discoverySessions()
  const { app } = rig(['cam-1'], { connect })
  await app.start()
  expect(connect).not.toHaveBeenCalled()
})

test("a view's shared client replaces the discovery session, which closes once the directory left it", async () => {
  const { connect, open } = discoverySessions()
  const { app, sessions, view } = rig([], { announced: 'offer', connect })
  await app.start()
  const discovery = await open()
  discovery.announce('multiview', 'news')

  app.add('news')
  // The view's player has no client yet: discovery still runs and still counts
  expect(discovery.disconnectCount).toBe(0)
  expect(sessions.at(-1)).toBe(1)

  const shared = new FakeClient()
  view('news').player.connect(shared)
  expect(sessions.at(-1)).toBe(1)
  await settle()
  expect(shared.namespacePrefixes).toEqual(['/multiview'])
  expect(discovery.cancelCount).toBe(1)
  expect(discovery.disconnectCount).toBe(1)
  expect(discovery.listenerCount('sessionterminated')).toBe(0)
})

test('a discovery session that ends detaches the directory and both feeds and its listener', async () => {
  const { connect, open } = discoverySessions()
  const { app, directory } = rig([], { announced: 'offer', connect })
  const detach = vi.spyOn(directory, 'detach')
  await app.start()
  const discovery = await open()
  const events = DISCOVERY_EVENTS
  for (const event of events) expect(discovery.listenerCount(event)).toBeGreaterThan(0)

  discovery.terminate()
  await settle()
  expect(detach).toHaveBeenCalled()
  for (const event of events) expect(discovery.listenerCount(event)).toBe(0)
})

test('stop removes the discovery session listener', async () => {
  const { connect, open } = discoverySessions()
  const { app } = rig([], { announced: 'offer', connect })
  await app.start()
  const discovery = await open()
  await app.stop()
  for (const event of DISCOVERY_EVENTS) expect(discovery.listenerCount(event)).toBe(0)
})

test('removing the last view opens a new discovery session', async () => {
  const { connect, open } = discoverySessions()
  const { app, view } = rig(['cam-1'], { connect })
  await app.start()
  view('cam-1').player.connect(new FakeClient())
  await settle()

  app.remove('cam-1')
  expect(connect).toHaveBeenCalledTimes(1)
  const discovery = await open()
  expect(discovery.namespacePrefixes).toEqual(['/multiview'])
})

test("a discovery session that sets up after a view's client came is closed at once", async () => {
  const { connect, open } = discoverySessions()
  const { app, sessions, view } = rig([], { announced: 'offer', connect })
  await app.start()
  app.add('news')
  view('news').player.connect(new FakeClient())
  await settle()

  const late = await open()
  expect(late.disconnectCount).toBe(1)
  expect(late.namespacePrefixes).toEqual([])
  expect(sessions.at(-1)).toBe(1)
})

test('a discovery session that ends by itself no longer counts', async () => {
  const { connect, open } = discoverySessions()
  const { app, sessions } = rig([], { connect })
  await app.start()
  const discovery = await open()
  expect(sessions.at(-1)).toBe(1)
  discovery.terminate()
  expect(sessions.at(-1)).toBe(0)
})

test('stop closes the discovery session', async () => {
  const { connect, open } = discoverySessions()
  const { app } = rig([], { connect })
  await app.start()
  const discovery = await open()
  await app.stop()
  expect(discovery.disconnectCount).toBe(1)
})
