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
import { TrackNumbering } from './numbering'

/** The locations `TrackNumbering` gives the frames `frameIndexes`, in order. */
function locations(gopFrames: number, frameIndexes: number[]): string[] {
  const numbering = new TrackNumbering(gopFrames)
  return frameIndexes.map((i) => {
    const { group, object } = numbering.locationOf(i)
    return `${group}/${object}`
  })
}

test('TrackNumbering: one group per GoP, object restarts at 0', () => {
  const all = locations(
    60,
    Array.from({ length: 62 }, (_, i) => i),
  )
  expect(all.slice(0, 2)).toEqual(['0/0', '0/1'])
  expect(all.slice(59)).toEqual(['0/59', '1/0', '1/1'])
})

test('TrackNumbering: a frame not sent leaves no gap in the object IDs (MSF-01 §6.2)', () => {
  expect(locations(20, [0, 2, 3, 7])).toEqual(['0/0', '0/1', '0/2', '0/3'])
})

test('TrackNumbering: a group whose first frame was not sent still starts at object 0', () => {
  expect(locations(20, [18, 19, 21, 22])).toEqual(['0/0', '0/1', '1/0', '1/1'])
})

test('TrackNumbering: the group comes from the frame index, also across a group with no frame', () => {
  expect(locations(20, [5, 45])).toEqual(['0/0', '2/0'])
})
