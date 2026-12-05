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
import { drawFrame } from './pattern'

/** A recording stand-in for the canvas context: the publisher tests run in node, without a canvas. */
function stubContext() {
  const fillTextCalls: unknown[][] = []
  const fillStyles: unknown[] = []
  const ctx = {
    canvas: { width: 1280, height: 720 },
    setTransform: () => {},
    fillRect: () => {},
    fillText: (...args: unknown[]) => fillTextCalls.push(args),
    set fillStyle(value: unknown) {
      fillStyles.push(value)
    },
  } as unknown as OffscreenCanvasRenderingContext2D
  return { ctx, fillTextCalls, fillStyles }
}

test('drawFrame: draws the name, shrunk to fit the frame', () => {
  const { ctx, fillTextCalls } = stubContext()
  drawFrame(ctx, { index: 1, name: 'a'.repeat(32) }, 0, 0)
  expect(fillTextCalls[0]).toEqual(['a'.repeat(32), 60, 60, 1160])
})
test('drawFrame: the colour follows the position in the list', () => {
  const first = stubContext()
  drawFrame(first.ctx, { index: 1, name: 'sport' }, 0, 0)
  expect(first.fillStyles[0]).toBe('hsl(210 55% 28%)')
  const second = stubContext()
  drawFrame(second.ctx, { index: 2, name: 'cartoon' }, 0, 0)
  expect(second.fillStyles[0]).toBe('hsl(20 55% 28%)')
})
