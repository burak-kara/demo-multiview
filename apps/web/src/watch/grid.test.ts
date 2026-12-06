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
import {
  canPlace,
  coveredParts,
  dragged,
  freeSpot,
  keyed,
  leastCoveredSpot,
  preset,
  stackOrder,
  type Rect,
} from './grid'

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
test('leastCoveredSpot covers the smallest share of the tiles, bottom-right first on ties', () => {
  // Two halves: every spot covers 8/36 in total (the straddling ones as 4/36 + 4/36)
  expect(leastCoveredSpot(preset(['a', 'b']))).toEqual(r(8, 4, 4, 2))
  const big = new Map([
    ['a', r(0, 0, 8, 6)],
    ['b', r(8, 0, 4, 3)],
    ['c', r(8, 3, 4, 3)],
  ])
  expect(leastCoveredSpot(big)).toEqual(r(4, 4, 4, 2))
  expect(leastCoveredSpot(new Map())).toEqual(r(8, 4, 4, 2))
  // {8,4} costs 1/20 + 1/40 and {0,4} costs 3/40: equal, but not as floats. Without the epsilon,
  // {0,4} wins (measured); the tie rule wants {8,4}.
  const tie = new Map([
    ['a', r(5, 0, 4, 5)],
    ['b', r(1, 0, 8, 5)],
  ])
  expect(leastCoveredSpot(tie)).toEqual(r(8, 4, 4, 2))
})

test('stackOrder puts the most recently raised id on top, whatever its area', () => {
  const layout = new Map([
    ['small', r(0, 0, 4, 2)],
    ['big', r(0, 0, 8, 4)],
  ])
  expect(stackOrder(layout, ['small', 'big'])).toEqual(['small', 'big'])
  expect(stackOrder(layout, ['big', 'small'])).toEqual(['big', 'small'])
})

test('stackOrder puts ids missing from recency below, larger first', () => {
  const layout = new Map([
    ['small', r(0, 0, 4, 2)],
    ['big', r(0, 0, 8, 4)],
  ])
  expect(stackOrder(layout, [])).toEqual(['big', 'small'])
  expect(stackOrder(layout, ['big'])).toEqual(['small', 'big'])
})

test('coveredParts of two disjoint rects is empty', () => {
  const layout = new Map([
    ['a', r(0, 0, 4, 2)],
    ['b', r(4, 0, 4, 2)],
  ])
  expect(coveredParts(layout, ['a', 'b'], 'a')).toEqual([])
})

test('coveredParts gives the cells of the view that a view above it covers', () => {
  const layout = new Map([
    ['big', r(0, 0, 8, 4)],
    ['small', r(2, 1, 4, 2)],
  ])
  expect(coveredParts(layout, ['small', 'big'], 'small')).toEqual([r(2, 1, 4, 2)])
})

test('coveredParts ignores views above that do not overlap and views below', () => {
  const layout = new Map([
    ['below', r(0, 0, 12, 6)],
    ['id', r(0, 0, 6, 4)],
    ['apart', r(8, 0, 4, 2)],
    ['over', r(4, 2, 4, 2)],
  ])
  expect(coveredParts(layout, ['below', 'id', 'apart', 'over'], 'id')).toEqual([r(4, 2, 2, 2)])
})
