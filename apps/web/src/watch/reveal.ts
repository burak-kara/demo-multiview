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

import type { Rect } from './grid'

/** CSS `mask-*` lists, one item per mask layer, the top layer first. */
export interface RevealMask {
  image: string
  size: string
  position: string
  composite: string
}

const FULL = 'linear-gradient(#000 0 0)'
/** Opaque at `--reveal: 0` (the part it cuts out is hidden), clear at 1 (the part is shown). */
const HOLE = 'linear-gradient(rgb(0 0 0 / calc(1 - var(--reveal))) 0 0)'

const pct = (fraction: number): string => `${fraction * 100}%`

/**
 * A `p%` position puts the point `p%` into the layer on the point `p%` into the box: the layer of
 * relative `length` starts at `start` when `p = start / (1 - length)`.
 */
const offset = (start: number, length: number): string => pct(length === 1 ? 0 : start / (1 - length))

/**
 * The mask that shows `target` except `parts` (rects in the same grid, inside `target`), whose
 * opacity follows `--reveal`. The top layer minus the union of the holes: each `mask-composite` item
 * combines its layer with the layers below it. Every list is given in full, as CSS repeats a short
 * list.
 */
export function revealMask(target: Rect, parts: readonly Rect[]): RevealMask {
  const holes = parts.map((part) => {
    const fx = (part.x - target.x) / target.w
    const fy = (part.y - target.y) / target.h
    const fw = part.w / target.w
    const fh = part.h / target.h
    return { size: `${pct(fw)} ${pct(fh)}`, position: `${offset(fx, fw)} ${offset(fy, fh)}` }
  })
  return {
    image: [FULL, ...holes.map(() => HOLE)].join(', '),
    size: ['100% 100%', ...holes.map((hole) => hole.size)].join(', '),
    position: ['0% 0%', ...holes.map((hole) => hole.position)].join(', '),
    composite: ['subtract', ...holes.map(() => 'add')].join(', '),
  }
}
