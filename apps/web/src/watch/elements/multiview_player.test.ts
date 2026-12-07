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
import { CHANNEL_HINTS } from '../../shell/channels'
import type { Rect } from '../grid'
import './multiview_view'
import type { MultiviewView } from './multiview_view'
import { MultiviewPlayer } from './multiview_player'

function player(): MultiviewPlayer {
  const element = document.createElement('multiview-player')
  document.body.append(element)
  return element
}

function view(label: string): MultiviewView {
  const element = document.createElement('multiview-view')
  element.label = label
  return element
}

function listen<T>(target: EventTarget, type: string): T[] {
  const details: T[] = []
  target.addEventListener(type, (event) => details.push((event as CustomEvent<T>).detail))
  return details
}

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
}

function pointer(target: Element, type: string, x: number, y: number): void {
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, bubbles: true, button: 0 }))
}

function twoViews(): { element: MultiviewPlayer; a: MultiviewView; b: MultiviewView } {
  const element = player()
  const a = view('cam-1')
  const b = view('cam-2')
  element.addView(a, 'cam-1')
  element.addView(b, 'cam-2')
  element.setLayout(
    new Map([
      ['cam-1', { x: 0, y: 0, w: 6, h: 6 }],
      ['cam-2', { x: 6, y: 0, w: 6, h: 6 }],
    ]),
  )
  return { element, a, b }
}

const box = (element: HTMLElement): string =>
  ['--x', '--y', '--w', '--h'].map((property) => element.style.getPropertyValue(property)).join(' ')

test('multiview-player is defined once, takes focus and holds the control bar', () => {
  const element = player()
  expect(element).toBeInstanceOf(MultiviewPlayer)
  expect(element.getAttribute('tabindex')).toBe('0')
  document.body.append(element)
  expect(element.querySelectorAll('.controls')).toHaveLength(1)
})

test('views on the last row are marked bottom-row', () => {
  const { element, a, b } = twoViews()
  expect(a.hasAttribute('bottom-row')).toBe(true)
  expect(b.hasAttribute('bottom-row')).toBe(true)

  element.setLayout(
    new Map([
      ['cam-1', { x: 0, y: 0, w: 6, h: 4 }],
      ['cam-2', { x: 6, y: 0, w: 6, h: 6 }],
    ]),
  )

  expect(a.hasAttribute('bottom-row')).toBe(false)
  expect(b.hasAttribute('bottom-row')).toBe(true)
})

test('a view without a rect is hidden and has no box', () => {
  const element = player()
  const a = view('cam-1')
  element.addView(a, 'cam-1')
  expect(a.hidden).toBe(true)
  expect(box(a)).toBe('   ')

  element.setLayout(new Map([['cam-1', { x: 0, y: 0, w: 6, h: 6 }]]))
  expect(a.hidden).toBe(false)
})

test('setLayout places views by box and keeps the same elements', () => {
  const element = player()
  const a = view('cam-1')
  const b = view('cam-2')
  const canvasA = a.canvas
  element.addView(a, 'cam-1')
  element.addView(b, 'cam-2')
  const first = new Map<string, Rect>([
    ['cam-1', { x: 0, y: 0, w: 8, h: 4 }],
    ['cam-2', { x: 8, y: 0, w: 4, h: 2 }],
  ])
  element.setLayout(first)
  expect(box(a)).toBe('0 0 8 4')
  expect(box(b)).toBe('8 0 4 2')

  element.setLayout(
    new Map([
      ['cam-1', first.get('cam-2')!],
      ['cam-2', first.get('cam-1')!],
    ]),
  )

  expect(box(a)).toBe('8 0 4 2')
  expect(box(b)).toBe('0 0 8 4')
  expect([...element.querySelectorAll('multiview-view')]).toEqual([a, b])
  expect(a.canvas).toBe(canvasA)
  expect(a.querySelector('canvas')).toBe(canvasA)
})

test('keys select, move, resize and remove', () => {
  const { element, a, b } = twoViews()
  const selections = listen<{ sourceId: string | undefined }>(element, 'viewselect')
  const layouts = listen<{ sourceId: string; rect: Rect }>(element, 'layoutrequest')
  const removals = listen<{ sourceId: string }>(element, 'removerequest')

  press(element, '2')
  expect(selections).toEqual([{ sourceId: 'cam-2' }])
  expect(element.selected).toBe('cam-2')
  expect(b.selected).toBe(true)
  expect(a.selected).toBe(false)

  press(element, 'ArrowLeft')
  expect(layouts).toEqual([{ sourceId: 'cam-2', rect: { x: 5, y: 0, w: 6, h: 6 } }])
  press(element, 'ArrowRight') // already at the right edge: nothing to request
  press(element, 'ArrowDown', { shiftKey: true }) // already at full height: nothing to request
  expect(layouts).toHaveLength(1)
  press(element, 'ArrowUp', { shiftKey: true })
  expect(layouts[1]).toEqual({ sourceId: 'cam-2', rect: { x: 6, y: 0, w: 6, h: 5 } })

  press(element, 'Delete')
  expect(removals).toEqual([{ sourceId: 'cam-2' }])

  press(element, 'Escape')
  expect(element.selected).toBeUndefined()
  expect(selections.at(-1)).toEqual({ sourceId: undefined })
  expect(b.selected).toBe(false)
})

test('keys do nothing without a selection or from inside a control', () => {
  const { element } = twoViews()
  const layouts = listen(element, 'layoutrequest')
  const removals = listen(element, 'removerequest')

  press(element, 'ArrowRight')
  press(element, 'Delete')
  expect(layouts).toHaveLength(0)
  expect(removals).toHaveLength(0)

  element.select('cam-1')
  press(element.querySelector<HTMLElement>('.reset')!, 'Delete')
  expect(removals).toHaveLength(0)
})

test('a view remove button reports a bubbling removerequest with the source id', () => {
  const { element, a } = twoViews()
  const removals = listen<{ sourceId: string }>(document.body, 'removerequest')

  a.querySelector<HTMLButtonElement>('.remove')!.click()
  expect(removals).toEqual([{ sourceId: 'cam-1' }])

  element.removeView('cam-1')
  a.dispatchEvent(new Event('removerequest'))
  expect(removals).toHaveLength(1)
  expect(a.isConnected).toBe(false)
})

test('the player takes at most six views and one view per source', () => {
  const element = player()
  for (let i = 1; i <= 6; i++) element.addView(view(`cam-${i}`), `cam-${i}`)
  expect(() => element.addView(view('cam-7'), 'cam-7')).toThrow('at most 6')
  element.removeView('cam-6')
  expect(() => element.addView(view('cam-1'), 'cam-1')).toThrow('already')
})

test('removing the selected view clears the selection', () => {
  const { element } = twoViews()
  element.select('cam-1')
  element.removeView('cam-1')
  expect(element.selected).toBeUndefined()
})

test('the + menu hides at six views', () => {
  const element = player()
  const button = element.querySelector<HTMLButtonElement>('.add')!
  expect(button.getAttribute('aria-label')).toBe('Add view')

  element.setAvailable(['cam-7'], true)
  expect(button.hasAttribute('hidden')).toBe(true)

  element.setAvailable(['cam-3'], false)
  expect(button.hasAttribute('hidden')).toBe(false)
})

test('choosing a source in the + menu requests it', () => {
  const element = player()
  const adds = listen<{ sourceId: string }>(element, 'addrequest')
  element.setAvailable(['cam-3', 'cam-4'], false)
  element.querySelector<HTMLButtonElement>('.add')!.click()
  const menu = element.querySelector<HTMLElement>('.add-menu')!
  expect(menu.hasAttribute('hidden')).toBe(false)

  menu.querySelectorAll('button')[1]!.click()

  expect(adds).toEqual([{ sourceId: 'cam-4' }])
  expect(menu.hasAttribute('hidden')).toBe(true)
})

test('Backspace removes the selected view as Delete does', () => {
  const { element } = twoViews()
  const removals = listen<{ sourceId: string }>(element, 'removerequest')
  element.select('cam-1')
  press(element, 'Backspace')
  expect(removals).toEqual([{ sourceId: 'cam-1' }])
})

test('the + menu closes on Escape and on a press outside, not on a press inside', () => {
  const element = player()
  element.setAvailable(['cam-3', 'cam-4'], false)
  const add = element.querySelector<HTMLButtonElement>('.add')!
  const menu = element.querySelector<HTMLElement>('.add-menu')!
  const open = (): void => {
    if (menu.hidden) add.click()
    expect(menu.hidden).toBe(false)
  }

  open()
  press(add, 'Escape')
  expect(menu.hidden).toBe(true)
  expect(add.getAttribute('aria-expanded')).toBe('false')

  open()
  pointer(menu, 'pointerdown', 1, 1)
  expect(menu.hidden).toBe(false)
  pointer(document.body, 'pointerdown', 1, 1)
  expect(menu.hidden).toBe(true)

  // A closed menu leaves no listener behind that acts on the next press
  pointer(document.body, 'pointerdown', 1, 1)
  expect(menu.hidden).toBe(true)
})

test('setSwitchDelay formats seconds', () => {
  const element = player()
  element.setSwitchDelay(1210, 720)
  expect(element.querySelector('.delay')!.textContent).toBe('last resize → first 720p frame: 1.21 s')
  // The text may be cut by the bar's width: the title keeps it whole
  expect(element.querySelector('.delay')!.getAttribute('title')).toBe('last resize → first 720p frame: 1.21 s')
})

test('the badges toggle sets badges-hidden and reset layout asks for a reset', () => {
  const element = player()
  const resets = listen(element, 'resetrequest')
  const toggle = element.querySelector<HTMLButtonElement>('.badges')!

  toggle.click()
  expect(element.hasAttribute('badges-hidden')).toBe(true)
  toggle.click()
  expect(element.hasAttribute('badges-hidden')).toBe(false)

  element.querySelector<HTMLButtonElement>('.reset')!.click()
  expect(resets).toHaveLength(1)
})

test('the fullscreen button fullscreens the parent of the player, not the player', () => {
  // The UA :fullscreen rule would stretch the player to the screen's aspect ratio
  const wrapper = document.createElement('div')
  document.body.append(wrapper)
  const element = document.createElement('multiview-player')
  wrapper.append(element)
  const onWrapper = vi.fn(() => Promise.resolve())
  const onPlayer = vi.fn(() => Promise.resolve())
  wrapper.requestFullscreen = onWrapper
  element.requestFullscreen = onPlayer
  element.querySelector<HTMLButtonElement>('.fullscreen')!.click()
  expect(onWrapper).toHaveBeenCalledOnce()
  expect(onPlayer).not.toHaveBeenCalled()
})

const exitFullscreen = document.exitFullscreen

afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenElement')
  document.exitFullscreen = exitFullscreen
})

test('in fullscreen, the fullscreen button exits it', () => {
  const wrapper = document.createElement('div')
  document.body.append(wrapper)
  const element = document.createElement('multiview-player')
  wrapper.append(element)
  const request = vi.fn(() => Promise.resolve())
  const exit = vi.fn(() => Promise.resolve())
  wrapper.requestFullscreen = request
  document.exitFullscreen = exit
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => wrapper })
  element.querySelector<HTMLButtonElement>('.fullscreen')!.click()
  expect(exit).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

test('the fullscreen button label and icon follow fullscreenchange, Esc included', () => {
  const wrapper = document.createElement('div')
  document.body.append(wrapper)
  const element = document.createElement('multiview-player')
  wrapper.append(element)
  const button = element.querySelector<HTMLButtonElement>('.fullscreen')!
  const path = (): string | null | undefined => button.querySelector('svg path')?.getAttribute('d')
  const enter = path()
  expect(button.getAttribute('aria-label')).toBe('Fullscreen')
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => wrapper })
  document.dispatchEvent(new Event('fullscreenchange'))
  expect(button.getAttribute('aria-label')).toBe('Exit fullscreen')
  expect(button.title).toBe('Exit fullscreen')
  expect(path()).not.toBe(enter)
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null })
  document.dispatchEvent(new Event('fullscreenchange'))
  expect(button.getAttribute('aria-label')).toBe('Fullscreen')
  expect(button.querySelectorAll('svg')).toHaveLength(1)
  expect(path()).toBe(enter)
})

test('the error overlay shows the message and Retry asks again', () => {
  const element = player()
  const retries = listen(element, 'retryrequest')
  const overlay = element.querySelector<HTMLElement>('.error')!
  expect(overlay.hasAttribute('hidden')).toBe(true)

  element.setError('Connection failed')
  expect(overlay.hasAttribute('hidden')).toBe(false)
  expect(overlay.textContent).toContain('Connection failed')
  overlay.querySelector('button')!.click()
  expect(retries).toHaveLength(1)

  element.setError(undefined)
  expect(overlay.hasAttribute('hidden')).toBe(true)
})

test('the empty state shows a message and requests the typed source', () => {
  const element = player()
  const adds = listen<{ sourceId: string }>(element, 'addrequest')
  const empty = element.querySelector<HTMLElement>('.empty')!
  expect(empty.hasAttribute('hidden')).toBe(true)

  element.setEmpty('Open the viewer link from the publisher')
  expect(empty.hasAttribute('hidden')).toBe(false)
  expect(empty.textContent).toContain('Open the viewer link from the publisher')

  const field = empty.querySelector<HTMLInputElement>('input')!
  field.value = ' cam-9 '
  empty.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(adds).toEqual([{ sourceId: 'cam-9' }])

  element.setEmpty(undefined)
  expect(empty.hasAttribute('hidden')).toBe(true)
})

test('Tab in the empty channel field takes the hint, and Open requests it', () => {
  const element = player()
  const adds = listen<{ sourceId: string }>(element, 'addrequest')
  element.setEmpty('No channel')
  const empty = element.querySelector<HTMLElement>('.empty')!
  const field = empty.querySelector<HTMLInputElement>('input')!
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  field.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(field.value).toBe(field.placeholder)
  empty.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(adds).toEqual([{ sourceId: field.placeholder }])
})

test('the empty state asks for a channel', () => {
  const element = player()
  element.setEmpty('x')

  const label = element.querySelector<HTMLLabelElement>('.empty form label')!
  expect(label.textContent.startsWith('Channel')).toBe(true)
  const field = label.querySelector<HTMLInputElement>('input.source-name')!
  expect(CHANNEL_HINTS).toContain(field.placeholder)
  expect(field.hasAttribute('aria-label')).toBe(false)
})

/** A player whose frame is 1200×600 px: one cell is 100×100 px. */
function framed(): { element: MultiviewPlayer; a: MultiviewView; b: MultiviewView } {
  const result = twoViews()
  result.element.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 600)
  return result
}

test('dragging a view body previews whole cells and requests once on release', () => {
  const { element, a } = framed()
  const layouts = listen<{ sourceId: string; rect: Rect }>(element, 'layoutrequest')
  const outline = element.querySelector<HTMLElement>('.outline')!
  expect(outline.hasAttribute('hidden')).toBe(true)

  pointer(a, 'pointerdown', 100, 100)
  pointer(a, 'pointermove', 102, 101) // under the 4 px threshold
  expect(outline.hasAttribute('hidden')).toBe(true)
  pointer(a, 'pointermove', 190, 100) // 90 px = 0.9 cell, rounds to 1
  expect(outline.hasAttribute('hidden')).toBe(false)
  expect(box(outline)).toBe('1 0 6 6')
  expect(layouts).toHaveLength(0)
  pointer(a, 'pointerup', 190, 100)

  expect(layouts).toEqual([{ sourceId: 'cam-1', rect: { x: 1, y: 0, w: 6, h: 6 } }])
  expect(outline.hasAttribute('hidden')).toBe(true)
  expect(box(a)).toBe('0 0 6 6') // the app, not the player, applies it
})

test('dragging the handle resizes; a click without a drag selects', () => {
  const { element, a, b } = framed()
  const layouts = listen<{ sourceId: string; rect: Rect }>(element, 'layoutrequest')
  const selections = listen<{ sourceId: string | undefined }>(element, 'viewselect')

  const handle = a.querySelector('.resize-handle')!
  pointer(handle, 'pointerdown', 600, 600)
  pointer(handle, 'pointermove', 400, 400) // -2 cells each way
  pointer(handle, 'pointerup', 400, 400)
  expect(layouts).toEqual([{ sourceId: 'cam-1', rect: { x: 0, y: 0, w: 4, h: 4 } }])
  expect(selections).toHaveLength(0)

  pointer(b, 'pointerdown', 700, 100)
  pointer(b, 'pointerup', 700, 100)
  expect(selections).toEqual([{ sourceId: 'cam-2' }])
  expect(layouts).toHaveLength(1)
})

test('a pointerdown on a view remove button starts no drag', () => {
  const { element, a } = framed()
  const layouts = listen(element, 'layoutrequest')
  const outline = element.querySelector<HTMLElement>('.outline')!
  const remove = a.querySelector('.remove')!

  pointer(remove, 'pointerdown', 100, 100)
  pointer(remove, 'pointermove', 400, 400)
  pointer(remove, 'pointerup', 400, 400)

  expect(outline.hasAttribute('hidden')).toBe(true)
  expect(layouts).toHaveLength(0)
})

test('removing the pressed view mid-drag ends the drag; a later drag works', () => {
  const { element, a, b } = framed()
  const layouts = listen<{ sourceId: string; rect: Rect }>(element, 'layoutrequest')
  const outline = element.querySelector<HTMLElement>('.outline')!

  pointer(a, 'pointerdown', 100, 100)
  pointer(a, 'pointermove', 300, 100)
  expect(outline.hasAttribute('hidden')).toBe(false)
  element.removeView('cam-1')
  expect(outline.hasAttribute('hidden')).toBe(true)
  pointer(b, 'pointerup', 300, 100)
  expect(layouts).toHaveLength(0)

  pointer(b, 'pointerdown', 700, 100)
  pointer(b, 'pointermove', 600, 100)
  pointer(b, 'pointerup', 600, 100)
  expect(layouts).toEqual([{ sourceId: 'cam-2', rect: { x: 5, y: 0, w: 6, h: 6 } }])
})

test('keys 1–6 follow the layout order, not the order the views were added', () => {
  const element = player()
  element.addView(view('cam-3'), 'cam-3')
  element.addView(view('cam-2'), 'cam-2')
  element.setLayout(
    new Map([
      ['cam-2', { x: 0, y: 0, w: 6, h: 6 }],
      ['cam-3', { x: 6, y: 0, w: 6, h: 6 }],
    ]),
  )
  element.focus()
  press(element, '1')
  expect(element.selected).toBe('cam-2')
  press(element, '2')
  expect(element.selected).toBe('cam-3')
})

test('a menu option carries the full source name in its title', () => {
  const element = player()
  element.setAvailable(['a-very-long-source-name'], false)
  expect(element.querySelector('.add-option')!.getAttribute('title')).toBe('a-very-long-source-name')
})

// Control bar auto-hide: the host carries `controls-idle` while the bar is hidden.
const IDLE_MS = 3000

afterEach(() => vi.useRealTimers())

function idleFrame(): { element: MultiviewPlayer; hidden: () => boolean } {
  vi.useFakeTimers()
  const element = player()
  return { element, hidden: () => element.hasAttribute('controls-idle') }
}

function bar(element: MultiviewPlayer, selector: string): HTMLElement {
  const found = element.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`no ${selector}`)
  return found
}

test('the control bar is shown on load and hidden after 3000 ms without activity', () => {
  const { hidden } = idleFrame()
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(IDLE_MS - 1)
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(1)
  expect(hidden()).toBe(true)
})

test('pointer activity shows the control bar and restarts the idle timer', () => {
  const { element, hidden } = idleFrame()
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
  pointer(element, 'pointermove', 5, 5)
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(IDLE_MS - 1)
  pointer(element, 'pointermove', 6, 6)
  vi.advanceTimersByTime(IDLE_MS - 1)
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(1)
  expect(hidden()).toBe(true)
  for (const type of ['pointerenter', 'pointerdown']) {
    pointer(element, type, 5, 5)
    expect(hidden()).toBe(false)
    vi.advanceTimersByTime(IDLE_MS)
    expect(hidden()).toBe(true)
  }
})

test('pointerleave hides the control bar at once', () => {
  const { element, hidden } = idleFrame()
  pointer(element, 'pointerleave', 0, 0)
  expect(hidden()).toBe(true)
})

test('a touch pointerleave after a tap does not hide the control bar', () => {
  const { element, hidden } = idleFrame()
  vi.advanceTimersByTime(IDLE_MS)
  element.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', bubbles: true, button: 0 }),
  )
  element.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 2, pointerType: 'touch' }))
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
})

test('focus inside the control bar keeps it shown, also on pointerleave', () => {
  const { element, hidden } = idleFrame()
  bar(element, '.reset').focus()
  vi.advanceTimersByTime(IDLE_MS * 2)
  expect(hidden()).toBe(false)
  pointer(element, 'pointerleave', 0, 0)
  expect(hidden()).toBe(false)
  bar(element, '.reset').blur()
  expect(hidden()).toBe(true)
})

test('an open "+ view" menu keeps the control bar shown, also on pointerleave', () => {
  const { element, hidden } = idleFrame()
  bar(element, '.add').click()
  vi.advanceTimersByTime(IDLE_MS * 2)
  expect(hidden()).toBe(false)
  pointer(element, 'pointerleave', 0, 0)
  expect(hidden()).toBe(false)
  bar(element, '.add').click()
  expect(hidden()).toBe(true)
})

test('a handled key shows the control bar for 3000 ms', () => {
  const { element, hidden } = idleFrame()
  for (const key of ['1', 'ArrowLeft', 'Delete', 'Backspace', 'Escape']) {
    vi.advanceTimersByTime(IDLE_MS)
    expect(hidden()).toBe(true)
    press(element, key)
    expect(hidden()).toBe(false)
  }
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
  press(element, 'q')
  expect(hidden()).toBe(true)
})

test('a new switch delay shows the control bar for 3000 ms', () => {
  const { element, hidden } = idleFrame()
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
  element.setSwitchDelay(1500, 720)
  expect(hidden()).toBe(false)
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
})

test('disconnecting clears the idle timer', () => {
  const { element, hidden } = idleFrame()
  element.remove()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(IDLE_MS * 2)
  expect(hidden()).toBe(false)
})

test('a mouse-focused bar button does not hold the control bar (:focus-visible only)', () => {
  const { element, hidden } = idleFrame()
  const button = bar(element, '.reset')
  // happy-dom reports every focus as :focus-visible: make this one a pointer focus
  const matches = button.matches.bind(button)
  vi.spyOn(button, 'matches').mockImplementation((selector) => selector !== ':focus-visible' && matches(selector))
  button.focus()
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
})

test('focus entering the player wakes an idle control bar', () => {
  const { element, hidden } = idleFrame()
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
  element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  expect(hidden()).toBe(false)
})

test('Tab and Shift+Tab wake an idle control bar', () => {
  const { element, hidden } = idleFrame()
  for (const init of [{}, { shiftKey: true }]) {
    vi.advanceTimersByTime(IDLE_MS)
    expect(hidden()).toBe(true)
    press(element, 'Tab', init)
    expect(hidden()).toBe(false)
  }
})

test('after a reconnect a focused bar button no longer holds the control bar', () => {
  const { element, hidden } = idleFrame()
  bar(element, '.reset').focus()
  element.remove()
  document.body.append(element)
  vi.advanceTimersByTime(IDLE_MS)
  expect(hidden()).toBe(true)
})

test('disconnecting closes the menu; an outside press closes it again after a reconnect', () => {
  const { element } = idleFrame()
  bar(element, '.add').click()
  expect(bar(element, '.add-menu').hidden).toBe(false)
  element.remove()
  expect(bar(element, '.add-menu').hidden).toBe(true)
  document.body.append(element)
  bar(element, '.add').click()
  expect(bar(element, '.add-menu').hidden).toBe(false)
  pointer(document.body, 'pointerdown', 0, 0)
  expect(bar(element, '.add-menu').hidden).toBe(true)
})

function pair(): { element: MultiviewPlayer; a: MultiviewView; b: MultiviewView; lay: (a: Rect, b: Rect) => void } {
  const element = player()
  const a = view('cam-1')
  const b = view('cam-2')
  element.addView(a, 'cam-1')
  element.addView(b, 'cam-2')
  const lay = (ra: Rect, rb: Rect): void =>
    element.setLayout(
      new Map([
        ['cam-1', ra],
        ['cam-2', rb],
      ]),
    )
  return { element, a, b, lay }
}

test('views placed in one layout stack larger below smaller', () => {
  const { a, b, lay } = pair()
  lay({ x: 0, y: 0, w: 6, h: 6 }, { x: 2, y: 2, w: 4, h: 2 })
  expect(a.style.zIndex).toBe('1')
  expect(b.style.zIndex).toBe('2')
})

test('a click raises a covered view', () => {
  const { a, b, lay } = pair()
  const big = { x: 0, y: 0, w: 6, h: 6 }
  const small = { x: 2, y: 2, w: 4, h: 2 }
  lay(big, small)
  pointer(a, 'pointerdown', 10, 10)
  pointer(a, 'pointerup', 10, 10)
  expect(Number(a.style.zIndex)).toBeGreaterThan(Number(b.style.zIndex))
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  pointer(b, 'pointerdown', 10, 10)
  pointer(b, 'pointerup', 10, 10)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['1', '2'])
})

test('keys 1-6 raise the selected view', () => {
  const { element, a, b, lay } = pair()
  lay({ x: 0, y: 0, w: 6, h: 6 }, { x: 2, y: 2, w: 4, h: 2 })
  press(element, '1')
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  press(element, '2')
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['1', '2'])
})

test('a press raises a view before a drag', () => {
  const { a, b, lay } = pair()
  lay({ x: 0, y: 0, w: 6, h: 6 }, { x: 2, y: 2, w: 4, h: 2 })
  pointer(a, 'pointerdown', 10, 10)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
})

test('a view added later goes on top of a raised view', () => {
  const { element, a, b, lay } = pair()
  lay({ x: 0, y: 0, w: 6, h: 6 }, { x: 6, y: 0, w: 6, h: 6 })
  pointer(a, 'pointerdown', 10, 10)
  pointer(a, 'pointerup', 10, 10)
  const c = view('cam-3')
  element.addView(c, 'cam-3')
  element.setLayout(
    new Map([
      ['cam-1', { x: 0, y: 0, w: 6, h: 6 }],
      ['cam-2', { x: 6, y: 0, w: 6, h: 6 }],
      ['cam-3', { x: 3, y: 0, w: 6, h: 6 }],
    ]),
  )
  expect(Number(c.style.zIndex)).toBeGreaterThan(Number(a.style.zIndex))
  expect(Number(c.style.zIndex)).toBeGreaterThan(Number(b.style.zIndex))
})

test('of two equal views, the one moved last is on top', () => {
  const { a, b, lay } = pair()
  const equal = { x: 0, y: 0, w: 4, h: 2 }
  lay(equal, equal)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['1', '2'])
  lay({ x: 1, y: 0, w: 4, h: 2 }, equal)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  lay({ x: 1, y: 0, w: 4, h: 2 }, equal)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  lay({ x: 1, y: 0, w: 4, h: 2 }, { x: 2, y: 0, w: 4, h: 2 })
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['1', '2'])
})

test('a removed view gives its rank back', () => {
  const { element, a, lay } = pair()
  lay({ x: 2, y: 2, w: 4, h: 2 }, { x: 0, y: 0, w: 6, h: 6 })
  expect(a.style.zIndex).toBe('2')
  element.removeView('cam-2')
  element.setLayout(new Map([['cam-1', { x: 2, y: 2, w: 4, h: 2 }]]))
  expect(a.style.zIndex).toBe('1')
})

test('a view put back with the same layout keeps its place in the stack', () => {
  const { element, a, lay } = pair()
  const equal = { x: 0, y: 0, w: 4, h: 2 }
  lay(equal, equal)
  element.removeView('cam-2')
  const again = view('cam-2')
  element.addView(again, 'cam-2')
  lay(equal, equal)
  expect([a.style.zIndex, again.style.zIndex]).toEqual(['1', '2'])
})

test('a view under an equal one is reached by keys', () => {
  const { element, lay } = pair()
  const equal = { x: 0, y: 0, w: 4, h: 2 }
  lay(equal, equal)
  const requests = listen<{ sourceId: string; rect: Rect }>(element, 'layoutrequest')
  press(element, '1')
  expect(element.selected).toBe('cam-1')
  press(element, 'ArrowRight')
  expect(requests).toEqual([{ sourceId: 'cam-1', rect: { x: 1, y: 0, w: 4, h: 2 } }])
})

test('a view without a rect has no z-index', () => {
  const { element, a, lay } = pair()
  lay({ x: 0, y: 0, w: 4, h: 2 }, { x: 4, y: 0, w: 4, h: 2 })
  expect(a.style.zIndex).toBe('1')
  element.setLayout(new Map([['cam-2', { x: 4, y: 0, w: 4, h: 2 }]]))
  expect(a.style.zIndex).toBe('')
})

// The raise reveal. A browser fires an animation's finish and cancel events later, so the fake
// fires them only when a test calls `end`.
class FakeAnimation extends EventTarget {
  readonly cancel = vi.fn()

  constructor(
    readonly target: Element,
    readonly keyframes: unknown,
    readonly options: unknown,
  ) {
    super()
  }

  end(type: 'finish' | 'cancel'): void {
    this.dispatchEvent(new Event(type))
  }
}

let animations: FakeAnimation[] = []
let reducedMotion = false

beforeEach(() => {
  animations = []
  reducedMotion = false
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, keyframes, options) {
    const animation = new FakeAnimation(this, keyframes, options)
    animations.push(animation)
    return animation as unknown as Animation
  })
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }) as MediaQueryList,
  )
})

afterEach(() => vi.restoreAllMocks())

const mask = (element: HTMLElement): string[] =>
  ['mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-composite'].map((property) =>
    element.style.getPropertyValue(property),
  )

const NO_MASK = ['', '', '', '', '']

/** cam-1 is an 8×4 view; cam-2, a 4×2 in its top right, is on top of it. */
function covered(): { element: MultiviewPlayer; a: MultiviewView; b: MultiviewView } {
  const { element, a, b, lay } = pair()
  lay({ x: 0, y: 0, w: 8, h: 4 }, { x: 4, y: 0, w: 4, h: 2 })
  return { element, a, b }
}

test('raising a covered view runs one reveal and clears the mask after it', () => {
  const { a } = covered()
  pointer(a, 'pointerdown', 10, 10)
  pointer(a, 'pointerup', 10, 10)
  expect(animations).toHaveLength(1)
  const [reveal] = animations
  expect(reveal!.target).toBe(a)
  expect(reveal!.keyframes).toEqual([{ '--reveal': 0 }, { '--reveal': 1 }])
  expect(reveal!.options).toEqual({ duration: 180, easing: 'cubic-bezier(0, 0, 0.2, 1)' })
  expect(mask(a)).toEqual([
    'linear-gradient(#000 0 0), linear-gradient(rgb(0 0 0 / calc(1 - var(--reveal))) 0 0)',
    '100% 100%, 50% 50%',
    '0% 0%, 100% 0%',
    'no-repeat',
    'subtract, add',
  ])
  reveal!.end('finish')
  expect(mask(a)).toEqual(NO_MASK)
})

test('raising an uncovered view runs no reveal', () => {
  const { a, b } = twoViews()
  pointer(a, 'pointerdown', 10, 10)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  expect(animations).toEqual([])
  expect(mask(a)).toEqual(NO_MASK)
})

test('with reduced motion, raising a covered view runs no reveal', () => {
  reducedMotion = true
  const { a, b } = covered()
  pointer(a, 'pointerdown', 10, 10)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  expect(animations).toEqual([])
  expect(mask(a)).toEqual(NO_MASK)
})

test('a new raise of a view cancels its reveal, and the late cancel event keeps the new mask', () => {
  const { element, a, b } = covered()
  press(element, '1')
  press(element, '2')
  press(element, '1')
  expect(animations.map((animation) => animation.target)).toEqual([a, b, a])
  const [first, , third] = animations
  expect(first!.cancel).toHaveBeenCalledOnce()
  first!.end('cancel')
  expect(mask(a)).not.toEqual(NO_MASK)
  third!.end('finish')
  expect(mask(a)).toEqual(NO_MASK)
})

test('removing a view cancels its reveal and clears its mask', () => {
  const { element, a } = covered()
  pointer(a, 'pointerdown', 10, 10)
  const [reveal] = animations
  element.removeView('cam-1')
  expect(reveal!.cancel).toHaveBeenCalledOnce()
  expect(mask(a)).toEqual(NO_MASK)
})

test('a reveal stops when setLayout moves the view', () => {
  const { element, a } = covered()
  pointer(a, 'pointerdown', 10, 10)
  const [reveal] = animations
  expect(mask(a)).not.toEqual(NO_MASK)
  element.setLayout(
    new Map([
      ['cam-1', { x: 0, y: 0, w: 6, h: 4 }],
      ['cam-2', { x: 4, y: 0, w: 4, h: 2 }],
    ]),
  )
  expect(reveal!.cancel).toHaveBeenCalledOnce()
  expect(mask(a)).toEqual(NO_MASK)
})
