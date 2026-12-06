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

import { logger } from 'moqtail/util'
import { afterEach, expect, test, vi } from 'vitest'
import { parseViewerConfig } from './config'

afterEach(() => vi.restoreAllMocks())

test('sources come from ?sources=, trimmed, unique, at most six', () => {
  expect(parseViewerConfig('?sources= cam-1,cam-2,,cam-1').sources).toEqual(['cam-1', 'cam-2'])
  expect(parseViewerConfig('?sources=a,b,c,d,e,f,g,h').sources).toHaveLength(6)
})

test('no parameters: no sources', () => {
  expect(parseViewerConfig('')).toEqual({ sources: [] })
  expect(parseViewerConfig('?session=3f9a1c02')).toEqual({ sources: [] })
})

test('names that are not channel names are dropped and logged', () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  expect(parseViewerConfig('?sources=news,a/b,quiz').sources).toEqual(['news', 'quiz'])
  expect(warn).toHaveBeenCalledWith(expect.any(String), expect.any(String), ['a/b'])
})

test('dropped names take no place among the six', () => {
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  expect(parseViewerConfig('?sources=A,a,b,c,d,e,f').sources).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
})
