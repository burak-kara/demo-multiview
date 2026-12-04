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

import { beforeEach, expect, test } from 'vitest'
import { TimelineModel } from '../timeline_model'
import { delayScale, delayToY, MvTimeline, timeToX } from './mv_timeline'

const NOW = 100_000

test('timeToX maps now to the right edge and the window start to the left edge', () => {
  expect(timeToX(NOW, NOW, 400, 20_000)).toBe(400)
  expect(timeToX(NOW - 20_000, NOW, 400, 20_000)).toBe(0)
  expect(timeToX(NOW - 10_000, NOW, 400, 20_000)).toBe(200)
})

test('delayToY maps 0 to the bottom of the line area and the maximum to its top', () => {
  expect(delayToY(0, 100, 10, 20)).toBe(30)
  expect(delayToY(100, 100, 10, 20)).toBe(10)
  expect(delayToY(50, 100, 10, 20)).toBe(20)
})

test('delayScale counts only the delays inside the window up to now, and has a floor', () => {
  const lane = (delays: { at: number; delay: number }[]) => ({ delays }) as never
  const lanes = [
    lane([
      { at: NOW - 30_000, delay: 900 },
      { at: NOW - 5_000, delay: 120 },
      { at: NOW + 1, delay: 700 },
    ]),
  ]
  expect(delayScale(lanes, NOW, 20_000)).toBe(120)
  expect(delayScale([lane([{ at: NOW, delay: 3 }])], NOW, 20_000)).toBe(50)
})

test('delayScale copes with more points than a call can spread', () => {
  const delays = Array.from({ length: 200_000 }, (_, i) => ({ at: NOW - 1_000, delay: i }))
  expect(delayScale([{ delays } as never], NOW, 20_000)).toBe(199_999)
})

test('delayToY clamps into the line area and copes with no maximum', () => {
  expect(delayToY(500, 100, 10, 20)).toBe(10)
  expect(delayToY(-5, 100, 10, 20)).toBe(30)
  expect(delayToY(5, 0, 10, 20)).toBe(30)
})

function timeline(): MvTimeline {
  const element = document.createElement('mv-timeline')
  document.body.append(element)
  return element
}

beforeEach(() => document.body.replaceChildren())

test('mv-timeline is defined and holds one canvas once connected', () => {
  const element = timeline()
  expect(element).toBeInstanceOf(MvTimeline)
  expect(element.querySelectorAll('canvas')).toHaveLength(1)
  element.remove()
  document.body.append(element)
  expect(element.querySelectorAll('canvas')).toHaveLength(1)
})

test('model, highlight and paused are kept', () => {
  const element = timeline()
  const model = new TimelineModel({ timeOrigin: 0 })
  element.model = model
  expect(element.model).toBe(model)
  expect(element.highlighted).toBeUndefined()
  element.highlight('cam-1')
  expect(element.highlighted).toBe('cam-1')
  element.highlight(undefined)
  expect(element.highlighted).toBeUndefined()
  expect(element.paused).toBe(false)
  element.paused = true
  expect(element.paused).toBe(true)
})

test('the canvas never gets a pixel width, so the host can shrink with its panel', async () => {
  const element = timeline()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  const canvas = element.querySelector('canvas')!
  expect(canvas.style.height).not.toBe('')
  expect(canvas.style.width).toBe('')
})

test('hovering a lane dispatches hoversource with its source, leaving clears it', async () => {
  const element = timeline()
  const model = new TimelineModel({ timeOrigin: 0 })
  const at = performance.now()
  model.marker('cam-1', 'high', at, 'SUBSCRIBE')
  model.marker('cam-2', 'high', at, 'SUBSCRIBE')
  element.model = model
  // One frame draws the lanes that the pointer is then tested against
  await new Promise((resolve) => requestAnimationFrame(resolve))
  const seen: (string | undefined)[] = []
  element.addEventListener('hoversource', (event) =>
    seen.push((event as CustomEvent<{ sourceId?: string }>).detail.sourceId),
  )
  const canvas = element.querySelector('canvas')!
  canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 5, clientY: 5 }))
  canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 6, clientY: 6 }))
  canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 5, clientY: 5000 }))
  canvas.dispatchEvent(new MouseEvent('pointerleave'))
  expect(seen).toEqual(['cam-1', undefined])
})
