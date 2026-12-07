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

import type { DataHeaderEvent, DataObjectEvent, DataStreamEndEvent } from 'moqtail/client'
import { expect, test } from 'vitest'
import { TIMELINE_WINDOW_MS, TimelineModel } from './timeline_model'

const cam1 = { sourceId: 'cam-1', track: 'high' }
const cam2 = { sourceId: 'cam-2', track: 'high' }

const header = (streamId: number, at: number, groupId = 0n): DataHeaderEvent => ({
  kind: 'header',
  direction: 'in',
  stream: 'subgroup',
  streamId,
  at,
  groupId,
})
const object = (streamId: number, at: number, payloadLength: number, locMs?: number): DataObjectEvent => ({
  kind: 'object',
  direction: 'in',
  streamId,
  at,
  groupId: 0n,
  objectId: 0n,
  payloadLength,
  ...(locMs !== undefined && { locTimestamp: BigInt(locMs * 1000) }),
})
const end = (streamId: number, at: number): DataStreamEndEvent => ({
  kind: 'end',
  direction: 'in',
  streamId,
  at,
  reason: 'fin',
})
const newModel = () => new TimelineModel({ timeOrigin: 0 })

test('a stream becomes one bar with its objects and bytes', () => {
  const model = newModel()
  model.header(header(1, 100, 7n), cam1)
  model.object(object(1, 110, 100))
  model.object(object(1, 120, 50))
  model.end(end(1, 130))
  const [lane] = model.lanes(200)
  expect(lane?.key).toBe('cam-1/high')
  expect(lane?.bars).toMatchObject([{ streamId: 1, group: 7n, start: 100, end: 130, objects: 2, bytes: 150 }])
})

test('an open stream has no end', () => {
  const model = newModel()
  model.header(header(1, 100), cam1)
  expect(model.lanes(200)[0]?.bars[0]?.end).toBeUndefined()
})

test('delays are measured above the session baseline across lanes', () => {
  const model = newModel()
  model.header(header(1, 1000), cam1)
  model.header(header(2, 1000), cam2)
  model.object(object(1, 1100, 10, 1000)) // raw 100 ms
  model.object(object(2, 1400, 10, 1000)) // raw 400 ms
  expect(model.baseline).toBe(100)
  const lanes = model.lanes(1500)
  expect(lanes[0]?.delays).toEqual([{ at: 1100, delay: 0 }])
  expect(lanes[1]?.delays).toEqual([{ at: 1400, delay: 300 }])
  expect(lanes[1]?.bars[0]).toMatchObject({ firstDelay: 300, lastDelay: 300 })
})

test('a lower delay later lowers the baseline for earlier points', () => {
  const model = newModel()
  model.header(header(1, 0), cam1)
  model.object(object(1, 400, 1, 0))
  model.object(object(1, 500, 1, 300)) // raw 200
  expect(model.lanes(600)[0]?.delays.map((point) => point.delay)).toEqual([200, 0])
})

test('an object of an unknown stream is ignored', () => {
  const model = newModel()
  model.object(object(9, 100, 10, 0))
  model.end(end(9, 110))
  expect(model.lanes(200)).toEqual([])
  expect(model.baseline).toBeUndefined()
})

test('a header without a track is ignored, with its objects', () => {
  const model = newModel()
  model.header(header(1, 100), undefined)
  model.object(object(1, 110, 10))
  expect(model.lanes(200)).toEqual([])
})

test('old bars go after the window, ended lanes after the linger', () => {
  const model = newModel()
  model.header(header(1, 0), cam1)
  model.object(object(1, 5, 10, 0))
  model.end(end(1, 10))
  model.marker('cam-1', 'high', 12, 'PUBLISH_DONE')
  model.ended('cam-1', 'high', 12)
  expect(model.lanes(0)[0]?.bars).toHaveLength(1)
  const late = model.lanes(20_011)[0]
  expect(late?.bars).toEqual([])
  expect(late?.delays).toEqual([])
  expect(model.lanes(20_012)).toHaveLength(1)
  expect(model.lanes(20_013)).toEqual([])
})

test('the window and the linger default to TIMELINE_WINDOW_MS', () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', 5, 'SUBSCRIBE')
  model.ended('cam-1', 'high', 10)
  expect(model.lanes(TIMELINE_WINDOW_MS + 5)[0]?.markers).toHaveLength(1)
  expect(model.lanes(TIMELINE_WINDOW_MS + 6)[0]?.markers).toEqual([])
  expect(model.lanes(TIMELINE_WINDOW_MS + 10)).toHaveLength(1)
  expect(model.lanes(TIMELINE_WINDOW_MS + 11)).toEqual([])
})

test('old markers go after the window', () => {
  const model = newModel()
  model.marker('cam-1', 'high', 5, 'SUBSCRIBE')
  model.header(header(1, 15_000), cam1)
  expect(model.lanes(20_005)[0]?.markers).toHaveLength(1)
  expect(model.lanes(20_006)[0]?.markers).toEqual([])
})

test('a lane without an end goes after its last data', () => {
  const model = newModel()
  model.header(header(1, 0), cam1)
  model.object(object(1, 1000, 10))
  expect(model.lanes(21_000)).toHaveLength(1)
  expect(model.lanes(21_001)).toEqual([])
})

test('an open bar stays while its lane lives', () => {
  const model = newModel()
  model.header(header(1, 0), cam1)
  model.object(object(1, 15_000, 10))
  expect(model.lanes(30_000)[0]?.bars).toHaveLength(1)
})

test('a new stream after the end revives the lane', () => {
  const model = newModel()
  model.header(header(1, 0), cam1)
  model.ended('cam-1', 'high', 10)
  model.header(header(2, 100), cam1)
  expect(model.lanes(30_000)[0]?.endedAt).toBeUndefined()
})

test('lanes are ordered by source, then rank', () => {
  const model = newModel()
  model.header(header(1, 0), { sourceId: 'cam-2', track: 'high' })
  model.header(header(2, 0), { sourceId: 'cam-1', track: 'low' })
  model.header(header(3, 0), { sourceId: 'cam-1', track: 'high' })
  model.describe('cam-1', 'low', { rank: 1, priority: 192 })
  model.describe('cam-1', 'high', { rank: 0, priority: 64 })
  const lanes = model.lanes(10)
  expect(lanes.map((lane) => lane.key)).toEqual(['cam-1/high', 'cam-1/low', 'cam-2/high'])
  expect(lanes[0]).toMatchObject({ rank: 0, priority: 64 })
})

test('describe does not make a lane', () => {
  const model = newModel()
  model.describe('cam-1', 'low', { rank: 1 })
  expect(model.lanes(10)).toEqual([])
})

test('describe sets the rendition tier', () => {
  const model = newModel()
  model.header(header(1, 0), { sourceId: 'cam-1', track: 'low' })
  model.describe('cam-1', 'low', { rank: 1, tier: 'low' })
  expect(model.lanes(10)[0]).toMatchObject({ rank: 1, tier: 'low' })
})

test('a marker creates its lane', () => {
  const model = newModel()
  model.marker('cam-1', 'high', 5, 'SUBSCRIBE')
  expect(model.lanes(10)[0]?.markers).toEqual([{ at: 5, label: 'SUBSCRIBE' }])
})

test('ended keeps the first end until new data revives the lane', () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', 1, 'SUBSCRIBE')
  expect(model.ended('cam-1', 'high', 10)).toBe(true)
  expect(model.ended('cam-1', 'high', 50)).toBe(false)
  expect(model.lanes(60)[0]?.endedAt).toBe(10)
})

test('ended is false for a lane that does not exist and does not create it', () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  expect(model.ended('cam-1', 'high', 10)).toBe(false)
  expect(model.lanes(20)).toEqual([])
})

test('new data after an end clears it, so the lane can end again', () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', 1, 'SUBSCRIBE')
  expect(model.ended('cam-1', 'high', 10)).toBe(true)
  model.header(header(1, 20), cam1)
  expect(model.lanes(25)[0]?.endedAt).toBeUndefined()
  expect(model.ended('cam-1', 'high', 30)).toBe(true)
  expect(model.lanes(35)[0]?.endedAt).toBe(30)
})
