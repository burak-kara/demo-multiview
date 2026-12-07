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

import { afterEach, expect, test, vi } from 'vitest'
import { logger } from 'moqtail/util'
import { background } from './background'

afterEach(() => {
  vi.restoreAllMocks()
})

test('background logs a rejection and never rethrows', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const failure = new Error('boom')

  background('[test]', Promise.reject(failure))
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(warn).toHaveBeenCalledWith('[test]', failure)
})

test('background logs nothing when the promise resolves', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)

  background('[test]', Promise.resolve(1))
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(warn).not.toHaveBeenCalled()
})
