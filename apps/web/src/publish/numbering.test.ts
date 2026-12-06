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
import { locationOf } from './numbering'

test('locationOf: one group per GoP, object restarts at 0', () => {
  expect(locationOf(0, 60)).toEqual({ group: 0n, object: 0n })
  expect(locationOf(59, 60)).toEqual({ group: 0n, object: 59n })
  expect(locationOf(60, 60)).toEqual({ group: 1n, object: 0n })
})
