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

/** Grid columns. */
export const COLUMNS = 12
/** Grid rows. */
export const ROWS = 6
/** Smallest width and height of a view, in cells. */
export const MIN_SIZE = 2
/** Largest number of views. */
export const MAX_VIEWS = 6

/** A view's place in the grid, in cells: `x` 0..11, `y` 0..5. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Source id to rect. */
export type Layout = ReadonlyMap<string, Rect>

/** Arrow keys that move or resize a view. */
export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

/** Rects of the preset layouts, in order: one 8×4 slot, then five 4×2 slots. */
const SLOTS: readonly Rect[] = [
  { x: 0, y: 0, w: 8, h: 4 },
  { x: 8, y: 0, w: 4, h: 2 },
  { x: 8, y: 2, w: 4, h: 2 },
  { x: 0, y: 4, w: 4, h: 2 },
  { x: 4, y: 4, w: 4, h: 2 },
  { x: 8, y: 4, w: 4, h: 2 },
]

/** Sizes that `freeSpot` tries, in order. */
const SPOT_SIZES: readonly [readonly [number, number], ...(readonly [number, number])[]] = [
  [4, 2],
  [3, 2],
  [2, 2],
]

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)

/** True when `rect` has whole-cell coordinates, is at least 2×2 and lies inside the grid. */
export function isValid(rect: Rect): boolean {
  const { x, y, w, h } = rect
  return (
    [x, y, w, h].every(Number.isInteger) &&
    w >= MIN_SIZE &&
    h >= MIN_SIZE &&
    x >= 0 &&
    y >= 0 &&
    x + w <= COLUMNS &&
    y + h <= ROWS
  )
}

/** True when `a` and `b` are the same rect. */
export function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

/** True when `a` and `b` share at least one cell. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** True when `rect` is valid and overlaps no rect of `layout` except the one of `id`. */
export function canPlace(layout: Layout, id: string, rect: Rect): boolean {
  if (!isValid(rect)) return false
  for (const [other, placed] of layout) {
    if (other !== id && overlaps(rect, placed)) return false
  }
  return true
}

/** Preset layout for `ids` (at most `MAX_VIEWS`; later ids get no rect): full frame, two halves, or the first slots of 8×4 + 4×2. */
export function preset(ids: readonly string[]): Map<string, Rect> {
  const slots: readonly Rect[] =
    ids.length === 1
      ? [{ x: 0, y: 0, w: COLUMNS, h: ROWS }]
      : ids.length === 2
        ? [
            { x: 0, y: 0, w: COLUMNS / 2, h: ROWS },
            { x: COLUMNS / 2, y: 0, w: COLUMNS / 2, h: ROWS },
          ]
        : SLOTS
  const layout = new Map<string, Rect>()
  for (const [i, id] of ids.slice(0, MAX_VIEWS).entries()) {
    const slot = slots[i]
    if (slot === undefined) break
    layout.set(id, { ...slot })
  }
  return layout
}

/** First free rect of 4×2, else 3×2, else 2×2 (rows top to bottom, columns left to right), or `undefined`. */
export function freeSpot(layout: Layout): Rect | undefined {
  for (const [w, h] of SPOT_SIZES) {
    for (let y = 0; y + h <= ROWS; y++) {
      for (let x = 0; x + w <= COLUMNS; x++) {
        const rect = { x, y, w, h }
        if (canPlace(layout, '', rect)) return rect
      }
    }
  }
  return undefined
}

/** The rect that `a` and `b` share, or `undefined` when apart. */
function common(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0 ? { x, y, w, h } : undefined
}

/** Cells that `a` and `b` share (0 when apart). */
function intersection(a: Rect, b: Rect): number {
  const part = common(a, b)
  return part ? part.w * part.h : 0
}

/** A candidate must beat the best cost by more than this. The costs are float sums: equal shares must tie. */
const COVER_EPSILON = 1e-9

/**
 * The 4×2 spot that covers the smallest share of the tiles of `layout`: for each tile, the covered
 * cells divided by the tile's cells, summed. The new tile goes over the largest tiles first.
 * On ties, the spot nearest the bottom right wins.
 */
export function leastCoveredSpot(layout: Layout): Rect {
  const [w, h] = SPOT_SIZES[0]
  let best: Rect = { x: COLUMNS - w, y: ROWS - h, w, h }
  let bestCost = Infinity
  for (let y = ROWS - h; y >= 0; y--) {
    for (let x = COLUMNS - w; x >= 0; x--) {
      const candidate = { x, y, w, h }
      let cost = 0
      for (const tile of layout.values()) cost += intersection(candidate, tile) / (tile.w * tile.h)
      if (cost < bestCost - COVER_EPSILON) {
        best = candidate
        bestCost = cost
      }
    }
  }
  return best
}

/**
 * Ids of `layout` from bottom to top: the last id is on top. `recency` lists ids from the least to
 * the most recently raised, and the ids in it come last in that order. An id not in it lies below
 * all of them: larger areas first, then in layout order.
 */
export function stackOrder(layout: Layout, recency: readonly string[]): string[] {
  const area = (id: string): number => {
    const rect = layout.get(id)
    return rect ? rect.w * rect.h : 0
  }
  const raised = recency.filter((id) => layout.has(id))
  const rest = [...layout.keys()].filter((id) => !raised.includes(id)).sort((a, b) => area(b) - area(a))
  return [...rest, ...raised]
}

/**
 * The parts of `id`'s rect that the views above it in `stack` (ids from bottom to top) cover: one
 * rect per covering view, in stack order. Empty when nothing covers it.
 */
export function coveredParts(layout: Layout, stack: readonly string[], id: string): Rect[] {
  const rect = layout.get(id)
  const index = stack.indexOf(id)
  if (!rect || index < 0) return []
  return stack.slice(index + 1).flatMap((other) => {
    const above = layout.get(other)
    const part = above && common(rect, above)
    return part ? [part] : []
  })
}

/** `start` moved or resized by whole cells, clamped into the grid and to at least 2×2. */
export function dragged(start: Rect, mode: 'move' | 'resize', dCol: number, dRow: number): Rect {
  if (mode === 'move') {
    return {
      ...start,
      x: clamp(start.x + dCol, 0, COLUMNS - start.w),
      y: clamp(start.y + dRow, 0, ROWS - start.h),
    }
  }
  return {
    ...start,
    w: clamp(start.w + dCol, MIN_SIZE, COLUMNS - start.x),
    h: clamp(start.h + dRow, MIN_SIZE, ROWS - start.y),
  }
}

/** `rect` moved (or, with `resize`, resized) by one cell in the arrow key's direction. */
export function keyed(rect: Rect, key: ArrowKey, resize: boolean): Rect {
  const dCol = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0
  const dRow = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0
  return dragged(rect, resize ? 'resize' : 'move', dCol, dRow)
}
