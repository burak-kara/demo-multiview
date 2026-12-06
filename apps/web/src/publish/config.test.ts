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
import { cameraNamespace, DEFAULT_SOURCE_NAMES, parseSourceNames } from './config'

test('parseSourceNames: trims entries, keeps order', () => {
  expect(parseSourceNames(' sport , cartoon ')).toEqual({ ok: true, names: ['sport', 'cartoon'] })
})
test('parseSourceNames: the default list is valid', () => {
  expect(parseSourceNames(DEFAULT_SOURCE_NAMES.join(', '))).toEqual({ ok: true, names: [...DEFAULT_SOURCE_NAMES] })
})
test('parseSourceNames: accepts 5 names and 32-character names', () => {
  expect(parseSourceNames('a,b,c,d,e')).toMatchObject({ ok: true })
  expect(parseSourceNames('a'.repeat(32))).toMatchObject({ ok: true })
})
test('parseSourceNames: errors', () => {
  expect(parseSourceNames('')).toEqual({ ok: false, error: 'Enter at least one source name.' })
  expect(parseSourceNames('  ')).toEqual({ ok: false, error: 'Enter at least one source name.' })
  expect(parseSourceNames('a,b,c,d,e,f')).toEqual({ ok: false, error: 'Enter at most 5 source names.' })
  expect(parseSourceNames('sport,')).toEqual({ ok: false, error: 'A source name is empty.' })
  expect(parseSourceNames('sport,,cartoon')).toEqual({ ok: false, error: 'A source name is empty.' })
  expect(parseSourceNames('Sport')).toEqual({
    ok: false,
    error: '"Sport" is not a valid source name: use 1 to 32 characters from a-z, 0-9 and -.',
  })
  expect(parseSourceNames('a/b')).toMatchObject({ ok: false })
  expect(parseSourceNames('a'.repeat(33))).toMatchObject({ ok: false })
  expect(parseSourceNames('sport, sport')).toEqual({ ok: false, error: '"sport" is named twice.' })
})
test('cameraNamespace: multiview/<name>', () => {
  expect(cameraNamespace('sport')).toBe('multiview/sport')
})
