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

import { beforeEach, expect, test, vi } from 'vitest'
import { logger } from 'moqtail/util'
import type { Rect } from './grid'
import { layoutKey, restoreLayout, savedRect, saveLayout } from './layout_store'

const KEY = layoutKey('multiview')
const IDS = ['cam-1', 'cam-2']
const A: Rect = { x: 0, y: 0, w: 6, h: 6 }
const B: Rect = { x: 6, y: 0, w: 6, h: 6 }

function stored(value: unknown): Storage {
  localStorage.setItem(KEY, typeof value === 'string' ? value : JSON.stringify(value))
  return localStorage
}

beforeEach(() => {
  localStorage.clear()
})

test('layoutKey prefixes the namespace prefix', () => {
  expect(layoutKey('multiview')).toBe('multiview-layout:multiview')
})

test('a saved layout is restored', () => {
  saveLayout(
    localStorage,
    KEY,
    new Map([
      ['cam-1', A],
      ['cam-2', B],
    ]),
  )
  expect(restoreLayout(localStorage, KEY, IDS)).toEqual(
    new Map([
      ['cam-1', A],
      ['cam-2', B],
    ]),
  )
})

test('nothing saved gives undefined', () => {
  expect(restoreLayout(localStorage, KEY, IDS)).toBeUndefined()
})

test('a missing id gives undefined', () => {
  expect(restoreLayout(stored([['cam-1', A]]), KEY, IDS)).toBeUndefined()
})

test('saved ids that are not shown are ignored', () => {
  const storage = stored([
    ['cam-1', A],
    ['cam-2', B],
    ['cam-3', { x: 0, y: 0, w: 2, h: 2 }],
  ])
  expect(restoreLayout(storage, KEY, IDS)).toEqual(
    new Map([
      ['cam-1', A],
      ['cam-2', B],
    ]),
  )
})

test('overlapping rects are restored', () => {
  const storage = stored([
    ['cam-1', A],
    ['cam-2', { x: 5, y: 0, w: 4, h: 4 }],
  ])
  expect(restoreLayout(storage, KEY, IDS)).toEqual(
    new Map([
      ['cam-1', A],
      ['cam-2', { x: 5, y: 0, w: 4, h: 4 }],
    ]),
  )
})

test('a rect below 2x2 gives undefined', () => {
  const storage = stored([
    ['cam-1', A],
    ['cam-2', { x: 6, y: 0, w: 1, h: 2 }],
  ])
  expect(restoreLayout(storage, KEY, IDS)).toBeUndefined()
})

test('a rect outside the grid gives undefined', () => {
  const storage = stored([
    ['cam-1', A],
    ['cam-2', { x: 10, y: 0, w: 4, h: 2 }],
  ])
  expect(restoreLayout(storage, KEY, IDS)).toBeUndefined()
})

test('malformed JSON gives undefined', () => {
  expect(restoreLayout(stored('not json'), KEY, IDS)).toBeUndefined()
})

test.each([
  ['an object', { 'cam-1': A }],
  ['null', null],
  ['a number', 3],
  ['an entry that is not a pair', [['cam-1'], ['cam-2', B]]],
  ['an entry that is not an array', ['cam-1', 'cam-2']],
  [
    'an id that is not a string',
    [
      [1, A],
      ['cam-2', B],
    ],
  ],
  [
    'a rect that is null',
    [
      ['cam-1', null],
      ['cam-2', B],
    ],
  ],
  [
    'a rect with a missing field',
    [
      ['cam-1', { x: 0, y: 0, w: 6 }],
      ['cam-2', B],
    ],
  ],
  [
    'a rect with a string field',
    [
      ['cam-1', { ...A, h: '6' }],
      ['cam-2', B],
    ],
  ],
  [
    'a rect with a non-finite field',
    [
      ['cam-1', { ...A, x: null }],
      ['cam-2', B],
    ],
  ],
])('JSON of the wrong shape (%s) gives undefined', (_name, value) => {
  expect(restoreLayout(stored(value), KEY, IDS)).toBeUndefined()
})

test('saveLayout does not throw when storage refuses, and warns', () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const full = {
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError')
    },
  } as unknown as Storage
  expect(() => saveLayout(full, KEY, new Map([['cam-1', A]]))).not.toThrow()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

test('saveLayout keeps the saved rects of other sources and replaces malformed data', () => {
  const C: Rect = { x: 0, y: 0, w: 4, h: 2 }
  saveLayout(
    stored([
      ['cam-1', C],
      ['cam-3', B],
    ]),
    KEY,
    new Map([['cam-1', A]]),
  )
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([
    ['cam-1', A],
    ['cam-3', B],
  ])

  saveLayout(stored('not json'), KEY, new Map([['cam-2', B]]))
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([['cam-2', B]])
})

test('savedRect gives the valid rect of one id, else undefined', () => {
  const storage = stored([
    ['cam-1', A],
    ['cam-2', { x: 11, y: 0, w: 4, h: 2 }],
  ])
  expect(savedRect(storage, KEY, 'cam-1')).toEqual(A)
  expect(savedRect(storage, KEY, 'cam-2')).toBeUndefined()
  expect(savedRect(storage, KEY, 'cam-3')).toBeUndefined()
  expect(savedRect(stored('not json'), KEY, 'cam-1')).toBeUndefined()
})

test('a storage that throws gives undefined', () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const denied = {
    getItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
  } as unknown as Storage
  expect(restoreLayout(denied, KEY, IDS)).toBeUndefined()
  expect(savedRect(denied, KEY, 'cam-1')).toBeUndefined()
  expect(warn).toHaveBeenCalledTimes(2)
  warn.mockRestore()
})
