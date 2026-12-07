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

import { afterEach, expect, test, vi } from 'vitest'
import { MultiviewControls } from './multiview_controls'
import type { MultiviewPlayer } from './multiview_player'
import './multiview_player'

function player(): MultiviewPlayer {
  const element = document.createElement('multiview-player')
  document.body.append(element)
  return element
}

/** The player's control bar. */
function controlsOf(element: MultiviewPlayer): MultiviewControls {
  const controls = element.querySelector('multiview-controls')
  if (!(controls instanceof MultiviewControls)) throw new Error('no multiview-controls')
  return controls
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

test('a menu option carries the full source name in its title', () => {
  const element = player()
  element.setAvailable(['a-very-long-source-name'], false)
  expect(element.querySelector('.add-option')!.getAttribute('title')).toBe('a-very-long-source-name')
})

// Control bar auto-hide: the control bar carries `controls-idle` while it is hidden.
const IDLE_MS = 3000

afterEach(() => vi.useRealTimers())

function idleFrame(): { element: MultiviewPlayer; hidden: () => boolean } {
  vi.useFakeTimers()
  const element = player()
  const controls = controlsOf(element)
  return { element, hidden: () => controls.hasAttribute('controls-idle') }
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
