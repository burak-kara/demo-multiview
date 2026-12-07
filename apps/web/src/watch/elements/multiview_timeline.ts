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
import { type Bar, type Lane, type Marker, TIMELINE_WINDOW_MS, type TimelineModel } from '../timeline_model'

const LOG = 'MultiviewTimeline'

/** The smallest text drawn (CSS px): the MOQtail apps' smallest text, `text-[10px]`. */
const MIN_FONT_PX = 10
/** Delay above the baseline (ms) from which the delay line turns red. */
const HIGH_DELAY_MS = 250
/** The delay scale never goes below this (ms), so a quiet lane does not fill the lane. */
const MIN_SCALE_MS = 50
/** Redraw interval under `prefers-reduced-motion` (ms): steps instead of a smooth scroll. */
const REDUCED_FRAME_MS = 1000
/** The gap (CSS px) between a marker and the top and bottom of its lane. */
const MARKER_INSET_PX = 2
/** How near (CSS px) a pointer must be to a marker to pick it. */
const MARKER_REACH_PX = 5

/** The x of time `at` in a plot `width` wide that shows the last `windowMs` ending at `now`. */
export function timeToX(at: number, now: number, width: number, windowMs: number): number {
  return width - ((now - at) / windowMs) * width
}

/**
 * The top of the delay scale (ms): the largest delay of the points in `[now - windowMs, now]`, at
 * least {@link MIN_SCALE_MS}. A point after `now` (the timeline is paused) does not count, so the
 * scale of a paused timeline stays as it was.
 */
export function delayScale(lanes: readonly Pick<Lane, 'delays'>[], now: number, windowMs: number): number {
  let max = MIN_SCALE_MS
  for (const { delays } of lanes) {
    for (const { at, delay } of delays) {
      if (at >= now - windowMs && at <= now && delay > max) max = delay
    }
  }
  return max
}

/**
 * The y of `delay` in a line area from `laneTop`, `laneHeight` high: 0 is its bottom, `maxDelay`
 * its top. A delay outside 0..`maxDelay` is clamped; with no maximum every delay sits at the bottom.
 */
export function delayToY(delay: number, maxDelay: number, laneTop: number, laneHeight: number): number {
  const ratio = maxDelay > 0 ? Math.min(Math.max(delay / maxDelay, 0), 1) : 0
  return laneTop + laneHeight - ratio * laneHeight
}

/** The y of the parts of one lane, in CSS px: drawing and hit testing both read it. */
export interface LaneLayout {
  barTop: number
  barHeight: number
  markerTop: number
  /** The bar row, where a pointer picks a bar: from `hitTop` up to, not including, `hitBottom`. */
  hitTop: number
  hitBottom: number
}

/** The layout of the lane that starts at `top` and is `laneHeight` high. */
export function laneLayout(top: number, laneHeight: number): LaneLayout {
  return {
    barTop: top + laneHeight * 0.1,
    barHeight: laneHeight * 0.26,
    markerTop: top + MARKER_INSET_PX,
    hitTop: top,
    hitBottom: top + laneHeight * 0.4,
  }
}

/** Where the canvas puts things, in CSS px. */
interface Geometry {
  labelWidth: number
  laneHeight: number
  plotWidth: number
  /** The canvas height: the host's, or more when the lanes need it. */
  height: number
}

/** The tokens the drawing reads from the page's CSS. */
export interface Palette {
  text: string
  muted: string
  hairline: string
  high: string
  mid: string
  low: string
  delay: string
  delayHigh: string
  highlight: string
  font: string
}

/** What the pointer is over, for the tooltip. */
type Hit = { kind: 'bar'; lane: Lane; bar: Bar } | { kind: 'marker'; lane: Lane; marker: Marker }

/**
 * `<multiview-timeline>`: the data timeline on one `<canvas>`, in light DOM. One lane per subscribed
 * track of its {@link TimelineModel}: a label column (`<source>/<track>`, priority, current
 * delay), bars per data stream in the upper part (coloured by the rendition's tier:
 * high, mid, low), the delay line in the lower part, and a tick per marker. Hovering
 * a bar or a marker shows a tooltip.
 *
 * The canvas has the size of its host times `devicePixelRatio`, so it is sharp on any screen,
 * and it redraws with `requestAnimationFrame` while the element is connected. While `paused`,
 * `now` is frozen. Under `prefers-reduced-motion` it redraws once a second instead of each frame.
 *
 * Events (bubbling): `hoversource {sourceId}`, with `sourceId` undefined when the pointer leaves
 * the lanes. The owner sets `model`, and `highlight(sourceId)` marks one source's lanes.
 */
export class MultiviewTimeline extends HTMLElement {
  readonly #canvas = document.createElement('canvas')
  readonly #tip = document.createElement('div')
  readonly #reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  #model: TimelineModel | undefined
  #highlighted: string | undefined
  #paused = false
  #frozenNow = 0
  #frame = 0
  #lastDraw = -Infinity
  #dirty = true
  #built = false
  #hovered: string | undefined
  /** The lanes of the latest draw, for hit tests. */
  #lanes: Lane[] = []
  #now = 0
  /** The palette and font size, read from the page's CSS when the element connects. */
  #palette: Palette | undefined
  #fontPx = MIN_FONT_PX
  #paletteLogged = false
  /** The lane count in the canvas's `aria-label`, so that the label is set only when it changes. */
  #labelledLanes = -1

  constructor() {
    super()
    this.#canvas.addEventListener('pointermove', (event) => this.#onPointerMove(event))
    this.#canvas.addEventListener('pointerleave', () => this.#onPointerLeave())
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#built = true
      this.#canvas.setAttribute('role', 'img')
      this.#tip.className = 'tip'
      this.#tip.hidden = true
      this.append(this.#canvas, this.#tip)
    }
    this.#readStyle()
    this.#dirty = true
    this.#frame = requestAnimationFrame(this.#tick)
  }

  disconnectedCallback(): void {
    cancelAnimationFrame(this.#frame)
  }

  /** Reads the palette and the font size once; a missing token is logged once per element. */
  #readStyle(): void {
    const style = getComputedStyle(this)
    this.#fontPx = Math.max(MIN_FONT_PX, parseFloat(style.fontSize) || MIN_FONT_PX)
    this.#palette = readPalette(style)
    if (!this.#palette && !this.#paletteLogged) {
      this.#paletteLogged = true
      logger.error(LOG, 'a CSS token of the palette is missing; nothing is drawn')
    }
  }

  get model(): TimelineModel | undefined {
    return this.#model
  }

  set model(model: TimelineModel | undefined) {
    this.#model = model
    this.#dirty = true
  }

  /** The source whose lanes are marked, if any. */
  get highlighted(): string | undefined {
    return this.#highlighted
  }

  /** Marks the lanes of `sourceId` (hovered or selected in another panel); `undefined` clears it. */
  highlight(sourceId: string | undefined): void {
    if (sourceId === this.#highlighted) return
    this.#highlighted = sourceId
    this.#dirty = true
  }

  get paused(): boolean {
    return this.#paused
  }

  /** While true, `now` stays where it was set: the window does not scroll. */
  set paused(paused: boolean) {
    if (paused === this.#paused) return
    this.#paused = paused
    if (paused) this.#frozenNow = performance.now()
    this.#dirty = true
  }

  readonly #tick = (): void => {
    this.#frame = requestAnimationFrame(this.#tick)
    const time = performance.now()
    const interval = this.#reducedMotion?.matches ? REDUCED_FRAME_MS : 0
    if (this.#paused ? !this.#dirty : !this.#dirty && time - this.#lastDraw < interval) return
    this.#lastDraw = time
    this.#dirty = false
    this.#draw(this.#paused ? this.#frozenNow : time)
  }

  #geometry(laneCount: number): Geometry {
    const fontPx = this.#fontPx
    const width = this.clientWidth
    const hostHeight = this.clientHeight
    const laneHeight = Math.min(Math.max(hostHeight / Math.max(laneCount, 1), fontPx * 2.6), fontPx * 4.5)
    const labelWidth = Math.min(fontPx * 14, width * 0.45)
    return {
      labelWidth,
      laneHeight,
      plotWidth: Math.max(width - labelWidth, 0),
      height: Math.max(hostHeight, laneCount * laneHeight),
    }
  }

  #draw(now: number): void {
    this.#now = now
    const palette = this.#palette
    if (!palette) return
    this.#lanes = this.#model?.lanes(now) ?? []
    const geometry = this.#geometry(this.#lanes.length)
    if (this.#labelledLanes !== this.#lanes.length) {
      this.#labelledLanes = this.#lanes.length
      this.#canvas.setAttribute(
        'aria-label',
        `Data timeline of the last ${TIMELINE_WINDOW_MS / 1000} seconds, ${this.#lanes.length} lanes`,
      )
    }
    const dpr = window.devicePixelRatio || 1
    const width = this.clientWidth
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(geometry.height * dpr)
    // Setting the size clears the canvas: only when it changed
    if (this.#canvas.width !== pixelWidth) this.#canvas.width = pixelWidth
    if (this.#canvas.height !== pixelHeight) this.#canvas.height = pixelHeight
    // The CSS width follows the host (styles.css); only the backing store is sized from it
    this.#canvas.style.height = `${geometry.height}px`
    const ctx = this.#canvas.getContext('2d')
    if (!ctx) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, geometry.height)
    ctx.font = `${this.#fontPx}px ${palette.font}`
    ctx.textBaseline = 'middle'
    if (this.#lanes.length === 0) {
      ctx.fillStyle = palette.muted
      ctx.fillText('Waiting for data…', this.#fontPx * 0.6, this.#fontPx * 1.2)
      return
    }
    const maxDelay = delayScale(this.#lanes, now, TIMELINE_WINDOW_MS)
    this.#lanes.forEach((lane, index) => this.#drawLane(ctx, lane, index, geometry, palette, maxDelay, width))
  }

  #drawLane(
    ctx: CanvasRenderingContext2D,
    lane: Lane,
    index: number,
    g: Geometry,
    palette: Palette,
    maxDelay: number,
    width: number,
  ): void {
    const top = index * g.laneHeight
    const now = this.#now
    const plotX = g.labelWidth
    const ended = lane.endedAt !== undefined
    const { barTop, barHeight, markerTop } = laneLayout(top, g.laneHeight)
    const lineTop = top + g.laneHeight * 0.42
    const lineHeight = g.laneHeight * 0.5

    if (lane.sourceId === this.#highlighted) {
      ctx.save()
      ctx.globalAlpha = 0.16
      ctx.fillStyle = palette.highlight
      ctx.fillRect(0, top, width, g.laneHeight)
      ctx.restore()
      ctx.fillStyle = palette.highlight
      ctx.fillRect(0, top, 3, g.laneHeight)
    }
    ctx.fillStyle = palette.hairline
    ctx.fillRect(0, top + g.laneHeight - 1, width, 1)

    // Label column: name, then priority and current delay
    ctx.fillStyle = ended ? palette.muted : palette.text
    ctx.fillText(fit(ctx, `${lane.sourceId}/${lane.track}`, g.labelWidth - 12), 8, top + g.laneHeight * 0.3)
    const last = lane.delays.at(-1)
    const parts = [
      lane.priority === undefined ? undefined : `p${lane.priority}`,
      last === undefined ? undefined : `${Math.round(last.delay)} ms`,
      ended ? 'ended' : undefined,
    ]
    ctx.fillStyle = palette.muted
    ctx.fillText(
      fit(ctx, parts.filter((part) => part !== undefined).join(' · '), g.labelWidth - 12),
      8,
      top + g.laneHeight * 0.72,
    )

    // Plot: clip so that bars and the line stay right of the label column
    ctx.save()
    ctx.beginPath()
    ctx.rect(plotX, top, g.plotWidth, g.laneHeight)
    ctx.clip()
    ctx.globalAlpha = ended ? 0.55 : 1

    ctx.fillStyle = barColor(lane, palette)
    for (const bar of lane.bars) {
      const x0 = plotX + timeToX(bar.start, now, g.plotWidth, TIMELINE_WINDOW_MS)
      const x1 = plotX + timeToX(bar.end ?? now, now, g.plotWidth, TIMELINE_WINDOW_MS)
      ctx.fillRect(x0, barTop, Math.max(x1 - x0, 2), barHeight)
    }

    this.#drawDelay(ctx, lane, g, palette, maxDelay, lineTop, lineHeight)

    ctx.globalAlpha = 1
    ctx.lineWidth = 1
    for (const marker of lane.markers) {
      const x = Math.round(plotX + timeToX(marker.at, now, g.plotWidth, TIMELINE_WINDOW_MS)) + 0.5
      ctx.strokeStyle = palette.text
      ctx.beginPath()
      ctx.moveTo(x, markerTop)
      ctx.lineTo(x, top + g.laneHeight - MARKER_INSET_PX)
      ctx.stroke()
      ctx.fillStyle = palette.text
      ctx.beginPath()
      ctx.moveTo(x - 4, markerTop)
      ctx.lineTo(x + 4, markerTop)
      ctx.lineTo(x, markerTop + 6)
      ctx.fill()
    }
    ctx.restore()
  }

  /** The delay as a line, red where it is over {@link HIGH_DELAY_MS}. */
  #drawDelay(
    ctx: CanvasRenderingContext2D,
    lane: Lane,
    g: Geometry,
    palette: Palette,
    maxDelay: number,
    lineTop: number,
    lineHeight: number,
  ): void {
    ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'
    let previous: { x: number; y: number } | undefined
    for (const { at, delay } of lane.delays) {
      const point = {
        x: g.labelWidth + timeToX(at, this.#now, g.plotWidth, TIMELINE_WINDOW_MS),
        y: delayToY(delay, maxDelay, lineTop, lineHeight),
      }
      if (previous) {
        ctx.strokeStyle = delay >= HIGH_DELAY_MS ? palette.delayHigh : palette.delay
        ctx.beginPath()
        ctx.moveTo(previous.x, previous.y)
        ctx.lineTo(point.x, point.y)
        ctx.stroke()
      }
      previous = point
    }
  }

  #onPointerMove(event: MouseEvent): void {
    const rect = this.#canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const geometry = this.#geometry(this.#lanes.length)
    const index = Math.floor(y / geometry.laneHeight)
    const lane = this.#lanes[index]
    this.#setHovered(lane?.sourceId)
    this.#showTip(lane ? this.#hit(lane, index, x, y, geometry) : undefined, event)
  }

  #onPointerLeave(): void {
    this.#setHovered(undefined)
    this.#tip.hidden = true
  }

  #setHovered(sourceId: string | undefined): void {
    if (sourceId === this.#hovered) return
    this.#hovered = sourceId
    this.dispatchEvent(new CustomEvent('hoversource', { bubbles: true, detail: { sourceId } }))
  }

  /** The marker, else the bar, under the point of `lane` (the lane at `index`), if any. */
  #hit(lane: Lane, index: number, x: number, y: number, g: Geometry): Hit | undefined {
    const plotX = x - g.labelWidth
    if (plotX < 0) return undefined
    const marker = lane.markers.find(
      (m) => Math.abs(timeToX(m.at, this.#now, g.plotWidth, TIMELINE_WINDOW_MS) - plotX) <= MARKER_REACH_PX,
    )
    if (marker) return { kind: 'marker', lane, marker }
    const { hitTop, hitBottom } = laneLayout(index * g.laneHeight, g.laneHeight)
    if (y < hitTop || y >= hitBottom) return undefined
    const bar = lane.bars.find((b) => {
      const x0 = timeToX(b.start, this.#now, g.plotWidth, TIMELINE_WINDOW_MS)
      const x1 = timeToX(b.end ?? this.#now, this.#now, g.plotWidth, TIMELINE_WINDOW_MS)
      return plotX >= x0 && plotX <= Math.max(x1, x0 + 2)
    })
    return bar ? { kind: 'bar', lane, bar } : undefined
  }

  #showTip(hit: Hit | undefined, event: MouseEvent): void {
    if (!hit) {
      this.#tip.hidden = true
      return
    }
    this.#tip.textContent = hit.kind === 'marker' ? hit.marker.label : barText(hit.bar)
    this.#tip.hidden = false
    const host = this.getBoundingClientRect()
    const x = event.clientX - host.left + this.scrollLeft
    const y = event.clientY - host.top + this.scrollTop
    // Flip to the left of the pointer near the right edge
    const flip = x > this.clientWidth - this.#tip.offsetWidth - 16
    this.#tip.style.left = `${flip ? x - this.#tip.offsetWidth - 12 : x + 12}px`
    this.#tip.style.top = `${y + 12}px`
  }
}

/** The colour of the lane's rendition tier; a lane not described yet is drawn mid. */
function barColor({ tier }: Lane, palette: Palette): string {
  return tier === 'high' ? palette.high : tier === 'low' ? palette.low : palette.mid
}

function barText(bar: Bar): string {
  const delay = (value: number | undefined): string => (value === undefined ? '–' : `${Math.round(value)} ms`)
  return `group ${bar.group} · ${bar.objects} objects · ${bar.bytes} bytes · delay ${delay(bar.firstDelay)} → ${delay(bar.lastDelay)}`
}

/** `text`, cut with an ellipsis to fit `maxWidth` px. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let end = text.length
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) end -= 1
  return `${text.slice(0, end)}…`
}

/**
 * The palette from the CSS alias tokens of `style`. A token is any CSS colour the canvas accepts
 * (such as `oklch(...)`), passed through trimmed. It returns `undefined` when a token or the font
 * is not set: the stylesheet defines them all, so a missing one is a bug to show, not to hide.
 */
export function readPalette(style: Pick<CSSStyleDeclaration, 'getPropertyValue' | 'fontFamily'>): Palette | undefined {
  const token = (name: string): string => style.getPropertyValue(name).trim()
  const palette = {
    text: token('--text'),
    muted: token('--muted'),
    hairline: token('--hairline'),
    high: token('--rendition-high'),
    mid: token('--rendition-mid'),
    low: token('--rendition-low'),
    delay: token('--delay'),
    delayHigh: token('--delay-high'),
    highlight: token('--highlight'),
    font: style.fontFamily.trim(),
  }
  return Object.values(palette).every(Boolean) ? palette : undefined
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-timeline': MultiviewTimeline
  }

  /** The bubbling events of `<multiview-timeline>`, with their payloads. */
  interface HTMLElementEventMap {
    hoversource: CustomEvent<{ sourceId: string | undefined }>
  }
}

if (!customElements.get('multiview-timeline')) customElements.define('multiview-timeline', MultiviewTimeline)
