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

import { describe, expect, test } from 'vitest'
import { choose, priorityOfRank, renditionRank, videoFraction } from './ladder'

describe('ladder', () => {
  test('videoFraction follows the letterboxed video height', () => {
    expect(videoFraction({ x: 0, y: 0, w: 12, h: 6 })).toBeCloseTo(1)
    expect(videoFraction({ x: 0, y: 0, w: 8, h: 4 })).toBeCloseTo(2 / 3)
    expect(videoFraction({ x: 0, y: 0, w: 4, h: 2 })).toBeCloseTo(1 / 3)
    expect(videoFraction({ x: 0, y: 0, w: 6, h: 6 })).toBeCloseTo(0.5) // width-limited
    expect(videoFraction({ x: 0, y: 0, w: 4, h: 3 })).toBeCloseTo(1 / 3) // narrower than 16:9
  })

  test('renditionRank splits the frame height into N bands', () => {
    expect([0.5, 1 / 3].map((f) => renditionRank(f, 2))).toEqual([0, 1])
    expect([1, 2 / 3, 0.5, 1 / 3, 1 / 6].map((f) => renditionRank(f, 3))).toEqual([0, 0, 1, 1, 2])
  })

  test('priorityOfRank spreads 64..192 evenly', () => {
    expect([priorityOfRank(0, 2), priorityOfRank(1, 2)]).toEqual([64, 192])
    expect([0, 1, 2].map((rank) => priorityOfRank(rank, 3))).toEqual([64, 128, 192])
    expect(priorityOfRank(0, 1)).toBe(64)
  })

  test('choose ranks the ladder by height whatever its order', () => {
    const ladder = [
      { id: 'low', height: 180 },
      { id: 'high', height: 720 },
    ]
    expect(choose(ladder, { x: 0, y: 0, w: 8, h: 4 })).toEqual({ id: 'high', rank: 0, priority: 64 })
    expect(choose(ladder, { x: 8, y: 0, w: 4, h: 2 })).toEqual({ id: 'low', rank: 1, priority: 192 })
  })

  test('choose rejects an empty ladder', () => {
    expect(() => choose([], { x: 0, y: 0, w: 4, h: 2 })).toThrow(RangeError)
  })
})
