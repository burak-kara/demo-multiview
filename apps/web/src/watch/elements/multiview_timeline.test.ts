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

import type { DataHeaderEvent, DataObjectEvent } from 'moqtail/client'
import { logger } from 'moqtail/util'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TIMELINE_WINDOW_MS, TimelineModel } from '../timeline_model'
import { delayScale, delayToY, laneLayout, MultiviewTimeline, readPalette, timeToX } from './multiview_timeline'

const NOW = 100_000

test('timeToX maps now to the right edge and the window start to the left edge', () => {
  expect(timeToX(NOW, NOW, 400, TIMELINE_WINDOW_MS)).toBe(400)
  expect(timeToX(NOW - TIMELINE_WINDOW_MS, NOW, 400, TIMELINE_WINDOW_MS)).toBe(0)
  expect(timeToX(NOW - 10_000, NOW, 400, TIMELINE_WINDOW_MS)).toBe(200)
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
  expect(delayScale(lanes, NOW, TIMELINE_WINDOW_MS)).toBe(120)
  expect(delayScale([lane([{ at: NOW, delay: 3 }])], NOW, TIMELINE_WINDOW_MS)).toBe(50)
})

test('delayScale copes with more points than a call can spread', () => {
  const delays = Array.from({ length: 200_000 }, (_, i) => ({ at: NOW - 1_000, delay: i }))
  expect(delayScale([{ delays }], NOW, TIMELINE_WINDOW_MS)).toBe(199_999)
})

test('delayToY clamps into the line area and copes with no maximum', () => {
  expect(delayToY(500, 100, 10, 20)).toBe(10)
  expect(delayToY(-5, 100, 10, 20)).toBe(30)
  expect(delayToY(5, 0, 10, 20)).toBe(30)
})

function timeline(): MultiviewTimeline {
  const element = document.createElement('multiview-timeline')
  document.body.append(element)
  return element
}

const TOKENS: Record<string, string> = {
  '--text': 'oklch(92.2% 0 none)',
  '--muted': 'oklch(70.8% 0 none)',
  '--hairline': 'oklch(26.9% 0 none)',
  '--rendition-high': 'oklch(62.3% 0.214 259.815)',
  '--rendition-mid': 'oklch(82.8% 0.111 230.318)',
  '--rendition-low': 'oklch(72.3% 0.219 149.579)',
  '--delay': 'oklch(76.9% 0.188 70.08)',
  '--delay-high': 'oklch(63.7% 0.237 25.331)',
  '--highlight': 'oklch(75% 0.183 55.934)',
}

let paletteSheet: HTMLStyleElement | undefined

/**
 * Sets the palette tokens and the font on each `<multiview-timeline>`, as styles.css does: happy-dom
 * loads no stylesheet and inherits no custom property, so the rule selects the element itself.
 */
function setPalette(tokens: Record<string, string> = TOKENS): void {
  clearPalette()
  const declarations = Object.entries(tokens).map(([name, value]) => `${name}: ${value};`)
  paletteSheet = document.createElement('style')
  paletteSheet.textContent = `multiview-timeline { ${declarations.join(' ')} font-family: monospace; }`
  document.head.append(paletteSheet)
}

function clearPalette(): void {
  paletteSheet?.remove()
  paletteSheet = undefined
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

beforeEach(() => {
  document.body.replaceChildren()
  setPalette()
})

afterEach(() => {
  clearPalette()
  vi.restoreAllMocks()
})

test('multiview-timeline is defined and holds one canvas once connected', () => {
  const element = timeline()
  expect(element).toBeInstanceOf(MultiviewTimeline)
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

test('a missing token draws nothing and logs once', async () => {
  clearPalette()
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  const element = timeline()
  element.model = new TimelineModel({ timeOrigin: 0 })
  await frame()
  await frame()
  await frame()
  expect(error).toHaveBeenCalledTimes(1)
  expect(error).toHaveBeenCalledWith('MultiviewTimeline', expect.any(String))
  expect(context).not.toHaveBeenCalled()
  expect(element.querySelector('canvas')!.hasAttribute('aria-label')).toBe(false)
})

test('reads the palette once, not per frame', async () => {
  const spy = vi.spyOn(window, 'getComputedStyle')
  const element = timeline()
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', performance.now(), 'SUBSCRIBE')
  element.model = model
  await frame()
  await frame()
  await frame()
  expect(spy).toHaveBeenCalledTimes(1)
})

test('the aria-label names the window and the lane count, and is set only when the count changes', async () => {
  const element = timeline()
  const canvas = element.querySelector('canvas')!
  const set = vi.spyOn(canvas, 'setAttribute')
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', performance.now(), 'SUBSCRIBE')
  element.model = model
  await frame()
  await frame()
  await frame()
  expect(canvas.getAttribute('aria-label')).toBe(
    `Data timeline of the last ${TIMELINE_WINDOW_MS / 1000} seconds, 1 lanes`,
  )
  expect(set.mock.calls.filter(([name]) => name === 'aria-label')).toHaveLength(1)
})

/** A subgroup stream of `group` on `sourceId/high`, opened at `at` and still open, with one object. */
function openBar(model: TimelineModel, streamId: number, sourceId: string, group: bigint, at: number): void {
  const header: DataHeaderEvent = { kind: 'header', direction: 'in', stream: 'subgroup', streamId, at, groupId: group }
  const object: DataObjectEvent = {
    kind: 'object',
    direction: 'in',
    streamId,
    at,
    groupId: group,
    objectId: 0n,
    payloadLength: 10,
  }
  model.header(header, { sourceId, track: 'high' })
  model.object(object)
}

test("a pointer on a lane's bar row hits that lane's bar, and only inside the row", async () => {
  const element = document.createElement('multiview-timeline')
  element.style.fontSize = '10px'
  // happy-dom has no layout: the host is 0 high, so a lane is the font-sized minimum, 2.6 em (26 px).
  // At 400 px wide, the label column is 14 em (140 px) and the plot is 260 px.
  Object.defineProperty(element, 'clientWidth', { configurable: true, value: 400 })
  document.body.append(element)
  const model = new TimelineModel({ timeOrigin: 0 })
  // Open bars 15 s old: each spans the right three quarters of the plot, whatever the frame time
  const start = performance.now() - 15_000
  openBar(model, 1, 'cam-1', 1n, start)
  openBar(model, 2, 'cam-2', 2n, start)
  element.model = model
  await frame()
  const canvas = element.querySelector('canvas')!
  const tip = element.querySelector<HTMLElement>('.tip')!
  const move = (clientY: number): void => {
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 140 + 200, clientY }))
  }
  const first = laneLayout(0, 26)
  const second = laneLayout(26, 26)
  move(second.hitTop)
  expect(tip.hidden).toBe(false)
  expect(tip.textContent).toBe('group 2 · 1 objects · 10 bytes · delay – → –')
  move(second.hitBottom)
  expect(tip.hidden).toBe(true)
  move(first.hitBottom - 1)
  expect(tip.hidden).toBe(false)
  expect(tip.textContent).toBe('group 1 · 1 objects · 10 bytes · delay – → –')
})

const stub = (tokens: Record<string, string>, fontFamily = '') => ({
  getPropertyValue: (name: string) => tokens[name] ?? '',
  fontFamily,
})

test('readPalette passes CSS colour tokens through unchanged, oklch included', () => {
  const palette = readPalette(stub({ ...TOKENS, '--rendition-high': ' oklch(62.3% 0.214 259.815) ' }, 'ui-monospace'))
  expect(palette?.high).toBe('oklch(62.3% 0.214 259.815)')
  expect(palette?.text).toBe('oklch(92.2% 0 none)')
  expect(palette?.font).toBe('ui-monospace')
})

test('readPalette gives undefined when a token or the font is missing', () => {
  const tokens = {
    '--text': 'white',
    '--muted': 'grey',
    '--hairline': 'black',
    '--rendition-high': 'blue',
    '--rendition-mid': 'cyan',
    '--rendition-low': 'green',
    '--delay': 'orange',
    '--delay-high': 'red',
    '--highlight': 'gold',
  }
  expect(readPalette(stub(tokens, 'monospace'))).toBeDefined()
  expect(readPalette(stub(tokens))).toBeUndefined()
  expect(readPalette(stub({ ...tokens, '--delay': '  ' }, 'monospace'))).toBeUndefined()
  expect(readPalette(stub({}, 'monospace'))).toBeUndefined()
})

test('laneLayout puts the bar row in the upper part of the lane and the hit rows over it', () => {
  const layout = laneLayout(100, 40)
  expect(layout.barTop).toBeCloseTo(104)
  expect(layout.barHeight).toBeCloseTo(10.4)
  expect(layout.markerTop).toBe(102)
  expect(layout.hitTop).toBe(100)
  expect(layout.hitBottom).toBeCloseTo(116)
  expect(layout.hitTop).toBeLessThanOrEqual(layout.barTop)
  expect(layout.hitBottom).toBeGreaterThanOrEqual(layout.barTop + layout.barHeight)
})

interface Fill {
  fillStyle: unknown
  globalAlpha: unknown
}

/** A 2D context that records the `fillStyle` and `globalAlpha` of each `fillRect`. */
function recordingContext(): { ctx: CanvasRenderingContext2D; fills: Fill[] } {
  const props: Fill = { fillStyle: '#000000', globalAlpha: 1 }
  const stack: Fill[] = []
  const fills: Fill[] = []
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    save: () => void stack.push({ ...props }),
    restore: () => {
      const saved = stack.pop()
      if (saved) Object.assign(props, saved)
    },
    fillRect: () => void fills.push({ ...props }),
    measureText: () => ({ width: 0 }),
  }
  const ctx = new Proxy<Record<string, unknown>>(
    {},
    {
      get: (store, name: string) =>
        methods[name] ?? (name in props ? props[name as keyof Fill] : (store[name] ?? (() => undefined))),
      set: (store, name: string, value) => {
        if (name in props) props[name as keyof Fill] = value
        else store[name] = value
        return true
      },
    },
  )
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills }
}

test('the highlight wash is the highlight token at 16 % alpha, then full alpha again', async () => {
  const { ctx, fills } = recordingContext()
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  const element = timeline()
  const model = new TimelineModel({ timeOrigin: 0 })
  model.marker('cam-1', 'high', performance.now(), 'SUBSCRIBE')
  element.model = model
  element.highlight('cam-1')
  await new Promise((resolve) => requestAnimationFrame(resolve))
  const wash = fills.findIndex((fill) => fill.fillStyle === 'oklch(75% 0.183 55.934)')
  expect(fills[wash]).toEqual({ fillStyle: 'oklch(75% 0.183 55.934)', globalAlpha: 0.16 })
  expect(fills[wash + 1]).toEqual({ fillStyle: 'oklch(75% 0.183 55.934)', globalAlpha: 1 })
  spy.mockRestore()
})
