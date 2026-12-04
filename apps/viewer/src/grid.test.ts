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

import { expect, test } from 'vitest'
import { canPlace, dragged, freeSpot, keyed, preset, type Rect } from './grid'

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h })

test('preset of one source fills the frame', () => {
  expect(preset(['a'])).toEqual(new Map([['a', r(0, 0, 12, 6)]]))
})
test('preset of two sources gives two halves', () => {
  expect([...preset(['a', 'b']).values()]).toEqual([r(0, 0, 6, 6), r(6, 0, 6, 6)])
})
test('preset of six sources: one 8×4 and five 4×2 slots in order', () => {
  expect([...preset(['a', 'b', 'c', 'd', 'e', 'f']).values()]).toEqual([
    r(0, 0, 8, 4),
    r(8, 0, 4, 2),
    r(8, 2, 4, 2),
    r(0, 4, 4, 2),
    r(4, 4, 4, 2),
    r(8, 4, 4, 2),
  ])
})
test('preset of three sources uses the first three slots', () => {
  expect([...preset(['a', 'b', 'c']).values()]).toEqual([r(0, 0, 8, 4), r(8, 0, 4, 2), r(8, 2, 4, 2)])
})
test('canPlace rejects overlap, leaving the grid and sizes below 2×2', () => {
  const layout = preset(['a', 'b'])
  expect(canPlace(layout, 'a', r(4, 0, 4, 2))).toBe(false) // into b
  expect(canPlace(layout, 'a', r(0, 0, 13, 6))).toBe(false)
  expect(canPlace(layout, 'a', r(0, 0, 1, 2))).toBe(false)
  expect(canPlace(layout, 'a', r(0, 0, 4, 2))).toBe(true) // over its own old rect
})
test('freeSpot tries 4×2, 3×2, 2×2, top-left first', () => {
  expect(freeSpot(new Map())).toEqual(r(0, 0, 4, 2))
  expect(freeSpot(preset(['a', 'b', 'c', 'd', 'e']))).toEqual(r(8, 4, 4, 2))
  expect(freeSpot(preset(['a', 'b', 'c', 'd', 'e', 'f']))).toBeUndefined()
  const hole = new Map([
    ['a', r(0, 0, 12, 4)],
    ['b', r(0, 4, 10, 2)],
  ])
  expect(freeSpot(hole)).toEqual(r(10, 4, 2, 2))
})
test('dragged clamps into the grid and keeps the minimum size', () => {
  expect(dragged(r(8, 4, 4, 2), 'move', 3, 3)).toEqual(r(8, 4, 4, 2))
  expect(dragged(r(0, 0, 4, 2), 'resize', -5, 1)).toEqual(r(0, 0, 2, 3))
})
test('keyed moves one cell, or resizes with Shift', () => {
  expect(keyed(r(2, 2, 4, 2), 'ArrowRight', false)).toEqual(r(3, 2, 4, 2))
  expect(keyed(r(2, 2, 4, 2), 'ArrowDown', true)).toEqual(r(2, 2, 4, 3))
})
