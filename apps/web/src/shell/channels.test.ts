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
import { CHANNEL_PATTERN, MAX_STREAMS } from '../publish/config'
import { CHANNEL_HINTS, pickChannelHint } from './channels'

/** The lowest and the highest value `random` can return. */
const FIRST = () => 0
const LAST = () => 1 - Number.EPSILON
/** Six cards plus as many burnt names still leave a free hint. */
const HINTS_PER_STREAM = 2

test('every hint is a valid, distinct channel name, and there are enough for a full page', () => {
  expect(CHANNEL_HINTS.every((hint) => CHANNEL_PATTERN.test(hint))).toBe(true)
  expect(new Set(CHANNEL_HINTS).size).toBe(CHANNEL_HINTS.length)
  expect(CHANNEL_HINTS.length).toBeGreaterThanOrEqual(HINTS_PER_STREAM * MAX_STREAMS)
})

test('pickChannelHint skips taken names', () => {
  const last = CHANNEL_HINTS[CHANNEL_HINTS.length - 1]
  const taken = new Set(CHANNEL_HINTS.slice(0, -1))
  expect(pickChannelHint(taken, FIRST)).toBe(last)
  expect(pickChannelHint(taken, LAST)).toBe(last)
})

test('pickChannelHint picks from every name when all are taken', () => {
  const taken = new Set(CHANNEL_HINTS)
  expect(pickChannelHint(taken, FIRST)).toBe(CHANNEL_HINTS[0])
  expect(pickChannelHint(taken, LAST)).toBe(CHANNEL_HINTS[CHANNEL_HINTS.length - 1])
})

test('pickChannelHint maps random over the free names', () => {
  expect(pickChannelHint(new Set(), FIRST)).toBe('news')
  expect(pickChannelHint(new Set(['news']), FIRST)).toBe('sports')
})
