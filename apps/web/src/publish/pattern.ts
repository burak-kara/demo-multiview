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

/** A test-pattern stream: `id` is the card id, and picks its colour. */
export interface PatternSpec {
  id: number
  name: string
}

/** The pattern is laid out at 1280x720 and scaled to the canvas, so every rendition shows the same picture. */
const LAYOUT_WIDTH = 1280
const LAYOUT_HEIGHT = 720
const HUES = [210, 20, 130, 280, 50]

/** Wall-clock time as `HH:MM:SS.mmm`, local time. */
export function clockText(nowMs: number): string {
  const d = new Date(nowMs)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

/**
 * What {@link drawFrame} uses of a 2D context. The worker's `OffscreenCanvasRenderingContext2D` and
 * the page's `CanvasRenderingContext2D` both have it; the worker's type checks do not know the
 * second one, and the page's checks do not know the worker's `canvas`.
 */
export type PatternContext = Pick<
  OffscreenCanvasRenderingContext2D,
  'setTransform' | 'fillStyle' | 'fillRect' | 'textBaseline' | 'font' | 'fillText'
> & { readonly canvas: { readonly width: number; readonly height: number } }

/**
 * Draws one frame of a stream's test pattern: its colour, a moving bar, its name, the frame number
 * and the time. The worker draws on an `OffscreenCanvas`; the Publish page's preview on a canvas.
 */
export function drawFrame(ctx: PatternContext, spec: PatternSpec, frameIndex: number, nowMs: number): void {
  const { width, height } = ctx.canvas
  ctx.setTransform(width / LAYOUT_WIDTH, 0, 0, height / LAYOUT_HEIGHT, 0, 0)

  const hue = HUES[(spec.id - 1) % HUES.length] ?? 0
  ctx.fillStyle = `hsl(${hue} 55% 28%)`
  ctx.fillRect(0, 0, LAYOUT_WIDTH, LAYOUT_HEIGHT)

  const barX = ((frameIndex * 8) % (LAYOUT_WIDTH + 120)) - 120
  ctx.fillStyle = `hsl(${hue} 80% 60%)`
  ctx.fillRect(barX, 0, 120, LAYOUT_HEIGHT)

  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'top'
  ctx.font = 'bold 120px system-ui, sans-serif'
  ctx.fillText(spec.name, 60, 60, LAYOUT_WIDTH - 120)
  ctx.font = '72px ui-monospace, monospace'
  ctx.fillText(`frame ${frameIndex}`, 60, 300)
  ctx.fillText(clockText(nowMs), 60, 420)
}
