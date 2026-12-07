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

import { beforeAll, expect, test } from 'vitest'
import type { Rect } from '../grid'
import { installMotionTokens } from '../testing'
import './multiview_view'
import type { MultiviewView } from './multiview_view'
import type { MultiviewPlayer } from './multiview_player'
import './multiview_player'
import { ViewDragController } from './view_drag'

beforeAll(installMotionTokens)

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

test('a cancelled or removed press requests nothing', () => {
  // A bare host, 1200×600 px (one cell is 100×100 px), with one 6×6 view
  const host = document.createElement('div')
  const outline = document.createElement('div')
  const target = document.createElement('div')
  outline.hidden = true
  host.append(target, outline)
  document.body.append(host)
  host.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 600)
  const rect: Rect = { x: 0, y: 0, w: 6, h: 6 }
  const raises: string[] = []
  const selections: string[] = []
  const requests: { sourceId: string; rect: Rect }[] = []
  const drag = new ViewDragController(
    host,
    outline,
    (element) => (target.contains(element) ? { sourceId: 'cam-1', view: target, rect } : undefined),
    (sourceId) => raises.push(sourceId),
    (sourceId) => selections.push(sourceId),
    (sourceId, next) => requests.push({ sourceId, rect: next }),
  )
  const startDrag = (): void => {
    pointer(target, 'pointerdown', 100, 100)
    pointer(target, 'pointermove', 300, 100)
    expect(outline.hidden).toBe(false)
  }

  // The browser cancels the press (a touch turned into a scroll)
  startDrag()
  pointer(target, 'pointercancel', 300, 100)
  expect(outline.hidden).toBe(true)
  pointer(target, 'pointermove', 400, 100)
  pointer(target, 'pointerup', 400, 100)
  expect(outline.hidden).toBe(true)

  // The pressed view is removed; another view's removal leaves the press alone
  startDrag()
  drag.cancel('cam-2')
  expect(outline.hidden).toBe(false)
  drag.cancel('cam-1')
  expect(outline.hidden).toBe(true)
  pointer(target, 'pointermove', 400, 100)
  pointer(target, 'pointerup', 400, 100)
  expect(outline.hidden).toBe(true)

  // Any press, whichever view it holds
  startDrag()
  drag.cancel()
  expect(outline.hidden).toBe(true)
  pointer(target, 'pointerup', 400, 100)

  expect(requests).toEqual([])
  expect(selections).toEqual([])
  expect(raises).toEqual(['cam-1', 'cam-1', 'cam-1'])

  // A later press still drags
  startDrag()
  pointer(target, 'pointerup', 300, 100)
  expect(requests).toEqual([{ sourceId: 'cam-1', rect: { x: 2, y: 0, w: 6, h: 6 } }])
  expect(outline.hidden).toBe(true)
})
