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
import type { Rect } from './grid'
import { revealMask } from './reveal'

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h })

const FULL = 'linear-gradient(#000 0 0)'
const HOLE = 'linear-gradient(rgb(0 0 0 / calc(1 - var(--reveal))) 0 0)'

test('revealMask is a full layer minus one hole per part, placed in the target', () => {
  expect(revealMask(r(0, 0, 8, 4), [r(4, 0, 4, 2)])).toEqual({
    image: `${FULL}, ${HOLE}`,
    size: '100% 100%, 50% 50%',
    position: '0% 0%, 100% 0%',
    composite: 'subtract, add',
  })
})

test('revealMask places a part relative to the target, not to the grid', () => {
  expect(revealMask(r(2, 1, 4, 2), [r(4, 2, 2, 1)])).toMatchObject({
    size: '100% 100%, 50% 50%',
    position: '0% 0%, 100% 100%',
  })
})

test('revealMask lists one hole and one add per part', () => {
  const mask = revealMask(r(0, 0, 8, 4), [r(0, 0, 4, 2), r(4, 2, 4, 2)])
  expect(mask.image).toBe(`${FULL}, ${HOLE}, ${HOLE}`)
  expect(mask.composite).toBe('subtract, add, add')
})

test('revealMask of a part equal to the target fills it', () => {
  const mask = revealMask(r(2, 1, 4, 2), [r(2, 1, 4, 2)])
  expect(mask.size).toBe('100% 100%, 100% 100%')
  expect(mask.position).toBe('0% 0%, 0% 0%')
})
