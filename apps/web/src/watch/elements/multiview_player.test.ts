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

import { logger } from 'moqtail/util'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { CHANNEL_HINTS } from '../../shell/channels'
import { COLUMNS, MAX_VIEWS, type Rect, ROWS } from '../grid'
import { installPopoverShim, MOTION_TOKENS } from '../testing'
import './multiview_view'
import type { MultiviewView } from './multiview_view'
import { MultiviewPlayer } from './multiview_player'

type Tokens = Readonly<Record<string, string>>

/**
 * A connected player, with `tokens` set on it before it connects, when it reads them (happy-dom
 * loads no stylesheet and inherits no custom property).
 */
function player(tokens: Tokens = MOTION_TOKENS): MultiviewPlayer {
  const element = document.createElement('multiview-player')
  for (const [name, value] of Object.entries(tokens)) element.style.setProperty(name, value)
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

test('the player sets --columns and --rows from grid.ts', () => {
  const element = player()
  expect(element.style.getPropertyValue('--columns')).toBe(String(COLUMNS))
  expect(element.style.getPropertyValue('--rows')).toBe(String(ROWS))
})

test('overlays follow the views layer in DOM order', () => {
  const element = player()
  const a = view('cam-1')
  element.addView(a, 'cam-1')
  expect([...element.children].map((child) => child.className || child.localName)).toEqual([
    'views',
    'outline',
    'backdrop',
    'empty',
    'error',
    'controls',
  ])
  expect(a.parentElement).toBe(element.querySelector('.views'))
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

test('Escape in the open menu closes it and keeps the selection; Escape on the player then clears it', () => {
  onTestFinished(installPopoverShim())
  const { element } = twoViews()
  element.setAvailable(['cam-3'], false)
  const add = element.querySelector<HTMLButtonElement>('.add')!
  const menu = element.querySelector<HTMLElement>('.add-menu')!
  const opens = {
    // Focus moves to the first item
    keyboard: (): void => {
      add.focus()
      press(add, 'ArrowDown')
    },
    // Focus stays on the button
    pointer: (): void => {
      pointer(add, 'pointerdown', 1, 1)
      add.click()
    },
  }

  for (const open of Object.values(opens)) {
    element.select('cam-2')
    open()
    expect(menu.matches(':popover-open')).toBe(true)

    // The key goes to the focused control; the browser's close request (the stand-in) closes the menu
    press(document.activeElement as HTMLElement, 'Escape')
    expect(menu.matches(':popover-open')).toBe(false)
    expect(element.selected).toBe('cam-2')
    expect(document.activeElement).toBe(add)

    press(element, 'Escape')
    expect(element.selected).toBeUndefined()
  }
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
  a.dispatchEvent(new Event('viewremoverequest'))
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

test('Backspace removes the selected view as Delete does', () => {
  const { element } = twoViews()
  const removals = listen<{ sourceId: string }>(element, 'removerequest')
  element.select('cam-1')
  press(element, 'Backspace')
  expect(removals).toEqual([{ sourceId: 'cam-1' }])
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

afterEach(() => vi.useRealTimers())

test('keys 1 to MAX_VIEWS select', () => {
  vi.useFakeTimers()
  const element = player()
  const ids = Array.from({ length: MAX_VIEWS }, (_, i) => `cam-${i + 1}`)
  for (const id of ids) element.addView(view(id), id)
  element.setLayout(new Map(ids.map((id, i) => [id, { x: i * 2, y: 0, w: 2, h: 2 }])))
  ids.forEach((id, i) => {
    press(element, String(i + 1))
    expect(element.selected).toBe(id)
  })

  // The key after MAX_VIEWS is not handled: it neither selects nor wakes the control bar
  const controls = element.querySelector('multiview-controls')!
  vi.advanceTimersByTime(3000)
  expect(controls.hasAttribute('controls-idle')).toBe(true)
  const beyond = new KeyboardEvent('keydown', { key: String(MAX_VIEWS + 1), bubbles: true, cancelable: true })
  element.dispatchEvent(beyond)
  expect(beyond.defaultPrevented).toBe(false)
  expect(element.selected).toBe(ids.at(-1))
  expect(controls.hasAttribute('controls-idle')).toBe(true)
})

function pair(tokens: Tokens = MOTION_TOKENS): {
  element: MultiviewPlayer
  a: MultiviewView
  b: MultiviewView
  lay: (a: Rect, b: Rect) => void
} {
  const element = player(tokens)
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
function covered(tokens: Tokens = MOTION_TOKENS): { element: MultiviewPlayer; a: MultiviewView; b: MultiviewView } {
  const { element, a, b, lay } = pair(tokens)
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

test('the reveal uses the --glide duration and the --ease-out curve', () => {
  const { a } = covered({ '--glide': '0.25s', '--ease-out': 'ease-in' })
  pointer(a, 'pointerdown', 10, 10)
  expect(animations.map((animation) => animation.options)).toEqual([{ duration: 250, easing: 'ease-in' }])
})

test('the player reads the motion tokens once, when it connects', () => {
  const { element, a } = covered({ '--glide': '0.25s', '--ease-out': 'ease-in' })
  element.style.setProperty('--glide', '0.5s')
  element.style.setProperty('--ease-out', 'linear')
  pointer(a, 'pointerdown', 10, 10)
  expect(animations.map((animation) => animation.options)).toEqual([{ duration: 250, easing: 'ease-in' }])
})

test.each([
  ['--glide is missing', { '--ease-out': 'ease-in' }],
  ['--glide is not a CSS time', { '--glide': '180', '--ease-out': 'ease-in' }],
  ['--ease-out is missing', { '--glide': '0.18s' }],
])('when %s, the player connects, logs once and raises views with no reveal', (_, tokens) => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
  const { element, a, b } = covered(tokens)
  expect(element.querySelector('.views')?.children).toHaveLength(2)
  expect(element.querySelector('.controls')).not.toBeNull()
  expect(error).toHaveBeenCalledOnce()
  expect(error.mock.calls[0]?.[0]).toBe('MultiviewPlayer')
  pointer(a, 'pointerdown', 10, 10)
  expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
  expect(animations).toEqual([])
  expect(mask(a)).toEqual(NO_MASK)
  expect(error).toHaveBeenCalledOnce()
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
