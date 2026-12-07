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
import { cssTime } from './css_time'

const GLIDE_MS = 180
const TWO_SECONDS_MS = 2000
const REJECTED = ['', '180', '0.18', '1m', '-1s', 's', '1.2.3s', 'calc(1s)', '0.18S', 'abs']

test('cssTime reads s and ms and rejects other units', () => {
  expect(cssTime('0.18s')).toBe(GLIDE_MS)
  expect(cssTime('180ms')).toBe(GLIDE_MS)
  expect(cssTime(' 0.18s ')).toBe(GLIDE_MS)
  expect(cssTime('2s')).toBe(TWO_SECONDS_MS)
  expect(cssTime('0s')).toBe(0)
  REJECTED.forEach((bad) => expect(() => cssTime(bad), bad).toThrow(/CSS time/))
})
