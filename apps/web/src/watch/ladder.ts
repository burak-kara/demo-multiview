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

import { COLUMNS, ROWS, type Rect } from './grid'

/** One rendition of a source: its track id and pixel height. */
export interface RenditionInfo {
  id: string
  height: number
}

/** The rendition a view should use, and the subscriber priority that goes with it. */
export interface Choice {
  id: string
  /** 0 is the highest rendition. */
  rank: number
  priority: number
}

/** Tolerance that keeps exact band edges (such as 1/3) in the upper band. */
const EPSILON = 1e-6
/** Subscriber priority of rank 0 (most important) and of the last rank. */
const PRIORITY_HIGH = 64
export const PRIORITY_LOW = 192

/** The grid frame is 16:9, so one cell is 16/COLUMNS wide and 9/ROWS high. */
const CELL_WIDTH = 16 / COLUMNS
const CELL_HEIGHT = 9 / ROWS

/** Share of the frame height that the letterboxed 16:9 video of `rect` fills. */
export function videoFraction(rect: Rect): number {
  const height = Math.min(rect.h * CELL_HEIGHT, (rect.w * CELL_WIDTH * 9) / 16)
  return height / 9
}

/** Rank (0 = highest) of the rendition for height share `f`, in `count` equal bands. */
export function renditionRank(f: number, count: number): number {
  const rank = count - 1 - Math.floor(f * count + EPSILON)
  return Math.min(Math.max(rank, 0), count - 1)
}

/** Subscriber priority of `rank`: 64 for rank 0, 192 for the last, even steps between. */
export function priorityOfRank(rank: number, count: number): number {
  if (count <= 1) return PRIORITY_HIGH
  return PRIORITY_HIGH + Math.round(((PRIORITY_LOW - PRIORITY_HIGH) * rank) / (count - 1))
}

/** How a rendition ranks in its ladder: the highest, the lowest, or between (a one-rendition ladder is `high`). */
export type Tier = 'high' | 'mid' | 'low'

/** A rendition with its rank (0 = highest) and tier in its ladder. */
export interface RankedRendition {
  id: string
  rank: number
  tier: Tier
}

/** Ranks the renditions by height, highest first. */
export function rankLadder(renditions: readonly RenditionInfo[]): RankedRendition[] {
  const ranked = [...renditions].sort((a, b) => b.height - a.height)
  return ranked.map(({ id }, rank) => ({
    id,
    rank,
    tier: rank === 0 ? 'high' : rank === ranked.length - 1 ? 'low' : 'mid',
  }))
}

/**
 * Picks the rendition and priority for a view at `rect`. Renditions are ranked by height, highest
 * first. Throws `RangeError` when the ladder is empty.
 */
export function choose(renditions: readonly RenditionInfo[], rect: Rect): Choice {
  if (renditions.length === 0) throw new RangeError('rendition ladder is empty')
  const ranked = rankLadder(renditions)
  const rank = renditionRank(videoFraction(rect), ranked.length)
  const rendition = ranked[rank]
  if (rendition === undefined) throw new RangeError(`rendition rank ${rank} is outside the ladder`)
  return { id: rendition.id, rank, priority: priorityOfRank(rank, ranked.length) }
}
