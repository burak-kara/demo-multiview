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

import { beforeEach, expect, test, vi } from 'vitest'
import { drawFrame } from '../pattern'
import type { StreamCard } from '../streams'
import { MultiviewStreamCard, type StreamCardProps } from './multiview_stream_card'

vi.mock('../pattern', () => ({ drawFrame: vi.fn() }))

/** Long enough for several frames of the 10 fps pattern. */
const PATTERN_TICKS_MS = 500

const NAMESPACE = 'multiview/3f9a1c02/news'

function card(overrides: Partial<StreamCard> = {}): StreamCard {
  return {
    id: 1,
    kind: 'test',
    deviceId: undefined,
    channel: 'news',
    hint: 'news',
    state: 'draft',
    message: undefined,
    ...overrides,
  }
}

function rig(overrides: Partial<StreamCard> = {}) {
  const element = document.createElement('multiview-stream-card')
  let props: StreamCardProps = {
    card: card(overrides),
    cameras: [{ deviceId: 'cam-a', label: 'FaceTime HD' }],
    blocked: {},
    namespace: NAMESPACE,
  }
  /** Shows `change` on top of what the card shows. */
  const show = (change: Partial<StreamCardProps>): void => {
    props = { ...props, ...change }
    element.update(props)
  }
  element.update(props)
  document.body.append(element)
  const action = element.querySelector<HTMLButtonElement>('button.action')!
  const remove = element.querySelector<HTMLButtonElement>('button.remove')!
  const source = element.querySelector<HTMLSelectElement>('select.source')!
  const channel = element.querySelector<HTMLInputElement>('input.channel')!
  return { element, action, remove, source, channel, show }
}

beforeEach(() => document.body.replaceChildren())

test('a draft card with a channel error has a disabled Go Live and shows the message', () => {
  const { element, action, show } = rig({ channel: 'news' })
  show({ channelError: 'This name was used in this session.' })
  expect(element).toBeInstanceOf(MultiviewStreamCard)
  expect(action.textContent).toBe('Go Live')
  expect(action.disabled).toBe(true)
  expect(element.querySelector('.error')?.textContent).toBe('This name was used in this session.')
  show({ channelError: undefined })
  expect(action.disabled).toBe(false)
  expect(element.querySelector<HTMLElement>('.error')?.hidden).toBe(true)
})

test("the channel placeholder is the card's hint", () => {
  const { channel, show } = rig({ channel: '', hint: 'harbor' })
  expect(channel.placeholder).toBe('harbor')
  show({ card: card({ channel: '', hint: 'garden' }) })
  expect(channel.placeholder).toBe('garden')
})

test('a live card shows Stop and no remove button', () => {
  const { action, remove, element } = rig({ state: 'live' })
  expect(action.textContent).toBe('Stop')
  expect(action.disabled).toBe(false)
  expect(action.classList.contains('stop')).toBe(true)
  expect(remove.hidden).toBe(true)
  expect(element.querySelector('.state')?.textContent).toBe('LIVE')
})

test('a starting card offers Cancel, which posts stop', () => {
  const { element, action, remove } = rig({ state: 'starting' })
  expect(action.textContent).toBe('Cancel')
  expect(action.disabled).toBe(false)
  expect(remove.hidden).toBe(true)
  const stops: unknown[] = []
  element.addEventListener('cardstop', (event) => stops.push((event as CustomEvent<unknown>).detail))
  action.click()
  expect(stops).toEqual([{ id: 1 }])
})

test('a stopped card shows its message, has no action and can be removed', () => {
  const { action, remove, element, channel } = rig({ state: 'stopped', message: 'connection lost' })
  expect(action.hidden).toBe(true)
  expect(remove.hidden).toBe(false)
  expect(channel.disabled).toBe(true)
  expect(element.querySelector('.state')?.textContent).toBe('stopped · connection lost')
})

test('a test card shows 720 · 360 · 180 and 10 fps; a camera card shows 720 · 180', () => {
  const { element, show } = rig({ kind: 'test' })
  expect(element.querySelector('.ladder')?.textContent).toBe('720 · 360 · 180')
  expect(element.querySelector<HTMLElement>('.fps')?.hidden).toBe(false)
  expect(element.querySelector('.fps')?.textContent).toBe('10 fps')
  show({ card: card({ kind: 'camera', deviceId: 'cam-a' }) })
  expect(element.querySelector('.ladder')?.textContent).toBe('720 · 180')
  expect(element.querySelector<HTMLElement>('.fps')?.hidden).toBe(true)
})

test('a blocked screen option is disabled with its title', () => {
  const { source, show } = rig()
  show({ blocked: { screen: 'Only one screen share per page.' } })
  const screen = [...source.options].find((option) => option.value === 'screen')!
  expect(screen.disabled).toBe(true)
  expect(screen.title).toBe('Only one screen share per page.')
  const camera = [...source.options].find((option) => option.value === 'camera:cam-a')!
  expect(camera.disabled).toBe(false)
  expect(camera.textContent).toBe('Camera — FaceTime HD')
})

test('a draft whose own kind is blocked cannot go live and says why', () => {
  const { element, action, show } = rig({ kind: 'camera', deviceId: 'cam-a' })
  show({ blocked: { camera: 'Only one camera stream per page.' } })
  expect(action.disabled).toBe(true)
  expect(element.querySelector('.error')?.textContent).toBe('Only one camera stream per page.')
})

test('the namespace shows under the channel, and health once live with stats', () => {
  const { element } = rig({ state: 'live' })
  expect(element.querySelector('.namespace')?.textContent).toBe(NAMESPACE)
  expect(element.querySelector<HTMLElement>('.health')?.hidden).toBe(true)
  element.stats = { fps: 10, dropped: 0, queue: 1 }
  expect(element.querySelector('.health')?.textContent).toBe('10 fps · 0 dropped · queue 1')
  expect(element.querySelector<HTMLElement>('.health')?.hidden).toBe(false)
})

test('edits, Go Live, Stop and remove are events with the card id', () => {
  const { action, remove, source, channel, show } = rig()
  const events: [string, unknown][] = []
  for (const type of ['cardedit', 'cardstart', 'cardstop', 'cardremove'])
    document.body.addEventListener(type, (event) => events.push([type, (event as CustomEvent<unknown>).detail]))

  channel.value = 'quiz'
  channel.dispatchEvent(new Event('input', { bubbles: true }))
  source.value = 'camera:cam-a'
  source.dispatchEvent(new Event('change', { bubbles: true }))
  source.value = 'screen'
  source.dispatchEvent(new Event('change', { bubbles: true }))
  action.click()
  remove.click()
  show({ card: card({ state: 'live' }) })
  action.click()

  expect(events).toEqual([
    ['cardedit', { id: 1, patch: { channel: 'quiz' } }],
    ['cardedit', { id: 1, patch: { kind: 'camera', deviceId: 'cam-a' } }],
    ['cardedit', { id: 1, patch: { kind: 'screen' } }],
    ['cardstart', { id: 1 }],
    ['cardremove', { id: 1 }],
    ['cardstop', { id: 1 }],
  ])
})

test('Tab in the empty channel field takes the hint as the channel', () => {
  const { element, channel } = rig({ channel: '', hint: 'harbor' })
  const edits: unknown[] = []
  element.addEventListener('cardedit', (event) => edits.push((event as CustomEvent<unknown>).detail))
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  channel.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(edits).toEqual([{ id: 1, patch: { channel: 'harbor' } }])
})

test('an unknown source kind from the select is ignored', () => {
  const { element, source } = rig()
  const listener = vi.fn()
  element.addEventListener('cardedit', listener)
  const option = document.createElement('option')
  option.value = 'bogus'
  source.append(option)
  source.value = 'bogus'
  source.dispatchEvent(new Event('change', { bubbles: true }))
  expect(listener).not.toHaveBeenCalled()
})

test('a camera without a device id (no permission yet) selects the kind only', () => {
  const { element, source, show } = rig()
  show({ cameras: [{ deviceId: '', label: '' }] })
  const listener = vi.fn<(detail: unknown) => void>()
  element.addEventListener('cardedit', (event) => listener((event as CustomEvent<unknown>).detail))
  const option = [...source.options].find((o) => o.value.startsWith('camera:'))!
  expect(option.textContent).toBe('Camera — Camera 1')
  source.value = option.value
  source.dispatchEvent(new Event('change', { bubbles: true }))
  expect(listener).toHaveBeenCalledWith({ id: 1, patch: { kind: 'camera' } })
})

test('a camera or screen card previews its stream in a muted video; a test card draws a canvas', () => {
  const { element, show } = rig({ kind: 'test' })
  expect(element.querySelector('.preview canvas')).not.toBeNull()
  expect(element.querySelector('.preview video')).toBeNull()
  const stream = new MediaStream()
  show({ card: card({ kind: 'screen', state: 'live' }), preview: stream })
  const video = element.querySelector<HTMLVideoElement>('.preview video')!
  expect(video.muted).toBe(true)
  expect(video.srcObject).toBe(stream)
  expect(element.querySelector('.preview canvas')).toBeNull()
})

test('the test-pattern preview animates in draft, starting and live, and not once stopped', () => {
  vi.useFakeTimers()
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  try {
    const { show } = rig({ kind: 'test', state: 'draft' })
    const states = ['draft', 'starting', 'live', 'stopped'] as const
    const animated = states.map((state) => {
      show({ card: card({ kind: 'test', state }) })
      vi.mocked(drawFrame).mockClear()
      vi.advanceTimersByTime(PATTERN_TICKS_MS)
      return vi.mocked(drawFrame).mock.calls.length > 0
    })
    expect(animated).toEqual([true, true, true, false])
  } finally {
    getContext.mockRestore()
    vi.useRealTimers()
  }
})

test('a stats update leaves the source select untouched', () => {
  const { element, source } = rig({ state: 'live' })
  const options = source.options.length
  const selected = source.selectedIndex
  element.stats = { fps: 10, dropped: 0, queue: 1 }
  expect(element.querySelector('select.source')).toBe(source)
  expect(source.options).toHaveLength(options)
  expect(source.selectedIndex).toBe(selected)
  expect(element.querySelector('.health')?.textContent).toBe('10 fps · 0 dropped · queue 1')
})
