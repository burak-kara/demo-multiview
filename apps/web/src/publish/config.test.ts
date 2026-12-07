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
import { CHANNEL_PATTERN } from '../shell/channels'
import { LADDERS, MAX_STREAMS } from './config'

test('LADDERS: GoP is 2 s at the ladder frame rate', () => {
  expect(LADDERS.camera.gopFrames).toBe(60)
  expect(LADDERS.screen.gopFrames).toBe(60)
  expect(LADDERS.test.gopFrames).toBe(20)
  for (const l of Object.values(LADDERS)) expect(l.gopFrames).toBe(l.framerate * 2)
})
test('LADDERS: camera and screen have high and low, the test pattern has three rungs', () => {
  expect(LADDERS.camera.renditions.map((r) => r.name)).toEqual(['high', 'low'])
  expect(LADDERS.screen.renditions.map((r) => r.name)).toEqual(['high', 'low'])
  expect(LADDERS.test.renditions.map((r) => r.name)).toEqual(['high', 'mid', 'low'])
  expect(LADDERS.test.renditions.map((r) => r.height)).toEqual([720, 360, 180])
  expect(LADDERS.test.renditions.map((r) => r.bitrate)).toEqual([1_000_000, 350_000, 125_000])
  expect(LADDERS.camera.renditions.map((r) => r.bitrate)).toEqual([2_000_000, 250_000])
})
test('LADDERS: frame rates', () => {
  expect(LADDERS.camera.framerate).toBe(30)
  expect(LADDERS.screen.framerate).toBe(30)
  expect(LADDERS.test.framerate).toBe(10)
})
test('CHANNEL_PATTERN and MAX_STREAMS', () => {
  expect(MAX_STREAMS).toBe(6)
  expect(CHANNEL_PATTERN.test('cam-1')).toBe(true)
  expect(CHANNEL_PATTERN.test('Cam')).toBe(false)
  expect(CHANNEL_PATTERN.test('a'.repeat(33))).toBe(false)
})
