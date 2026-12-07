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
import type { LogRow, WireLog } from '../wire_log'

const LOG = 'viewer/wire-log'
/** How near the bottom (CSS px) the list counts as scrolled to the bottom. */
const BOTTOM_REACH_PX = 4

const ARROWS = { out: '→', in: '←', note: '·' } as const

/** The text after the type: request id, fields and round-trip time. */
const detailOf = (row: LogRow): string =>
  [
    row.requestId === undefined ? '' : `req ${row.requestId}`,
    row.text,
    row.rttMs === undefined ? '' : `${Math.round(row.rttMs)} ms`,
  ]
    .filter(Boolean)
    .join(' · ')

/** What a row shows; a row that the feed changed later (pairing, source) differs from this. */
const signature = (row: LogRow): string => `${row.sourceId ?? ''}|${detailOf(row)}`

/** A rendered row. */
interface Shown {
  element: HTMLLIElement
  detail: HTMLSpanElement
  signature: string
}

/**
 * `<multiview-wire-log>`: the control messages of a {@link WireLog} as rows (time with tabular figures,
 * direction, type, detail), in light DOM. Rows are drawn at most once per animation frame; the
 * list stays at the bottom unless the user scrolled up. The feed changes rows after adding them
 * (a reply's round-trip time, a REQUEST_UPDATE's source), so each frame also redraws changed rows.
 *
 * Buttons: "only <selected>" (disabled with no selection) filters to the owner's `selected`
 * source; "pause" freezes the log (`pausechange {paused}`, bubbling, for the owner to pause
 * the timeline too); "copy" puts the shown rows on the clipboard as text.
 *
 * Events (bubbling): `hoversource {sourceId}`, `sourceId` undefined when the pointer leaves the
 * rows or is over a row of no source. The owner sets `log`, `selected`, and `highlight(sourceId)`
 * marks one source's rows.
 */
export class MultiviewWireLog extends HTMLElement {
  readonly #list = document.createElement('ol')
  readonly #only = document.createElement('button')
  readonly #pause = document.createElement('button')
  readonly #copy = document.createElement('button')
  readonly #shown = new Map<LogRow, Shown>()
  #rendered: LogRow[] = []
  #log: WireLog | undefined
  #filter: string | undefined
  #selected: string | undefined
  #highlighted: string | undefined
  #hovered: string | undefined
  #stick = true
  #frame = 0
  #built = false

  constructor() {
    super()
    this.#list.className = 'rows'
    this.#list.addEventListener('scroll', () => {
      const { scrollTop, clientHeight, scrollHeight } = this.#list
      this.#stick = scrollTop + clientHeight >= scrollHeight - BOTTOM_REACH_PX
    })
    this.#list.addEventListener('pointerover', (event) => {
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>('.row') : null
      this.#hover(row?.dataset['source'])
    })
    this.#list.addEventListener('pointerleave', () => this.#hover(undefined))
    this.#only.addEventListener('click', () => this.filter(this.#filter === undefined ? this.#selected : undefined))
    this.#pause.addEventListener('click', () => {
      this.paused = !this.paused
      this.dispatchEvent(new CustomEvent('pausechange', { bubbles: true, detail: { paused: this.paused } }))
    })
    this.#copy.addEventListener('click', () => this.#copyText())
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#built = true
      this.#only.className = 'only'
      this.#pause.className = 'pause'
      this.#copy.className = 'copy'
      this.#pause.setAttribute('aria-pressed', 'false')
      this.#copy.textContent = 'copy'
      const bar = document.createElement('div')
      bar.className = 'bar'
      bar.append(this.#only, this.#pause, this.#copy)
      this.#list.setAttribute('aria-label', 'Control messages')
      this.append(bar, this.#list)
      this.#updateButtons()
    }
    this.#frame = requestAnimationFrame(this.#tick)
  }

  disconnectedCallback(): void {
    cancelAnimationFrame(this.#frame)
  }

  get log(): WireLog | undefined {
    return this.#log
  }

  set log(log: WireLog | undefined) {
    this.#log = log
    this.#updateButtons()
  }

  /** The source "only" would filter to, if any. */
  get selected(): string | undefined {
    return this.#selected
  }

  set selected(sourceId: string | undefined) {
    this.#selected = sourceId
    this.#updateButtons()
  }

  /** True while the log is frozen. */
  get paused(): boolean {
    return this.#log?.paused ?? false
  }

  set paused(paused: boolean) {
    if (this.#log) this.#log.paused = paused
    this.#updateButtons()
  }

  /** Shows only the rows of `sourceId`; `undefined` shows all rows. */
  filter(sourceId: string | undefined): void {
    this.#filter = sourceId
    this.#updateButtons()
  }

  /** Marks the rows of `sourceId` (hovered or selected in another panel); `undefined` clears it. */
  highlight(sourceId: string | undefined): void {
    if (sourceId === this.#highlighted) return
    this.#highlighted = sourceId
    for (const [row, { element }] of this.#shown) element.classList.toggle('highlighted', this.#marked(row))
  }

  readonly #tick = (): void => {
    this.#frame = requestAnimationFrame(this.#tick)
    this.#render()
  }

  #marked(row: LogRow): boolean {
    return this.#highlighted !== undefined && row.sourceId === this.#highlighted
  }

  #hover(sourceId: string | undefined): void {
    if (sourceId === this.#hovered) return
    this.#hovered = sourceId
    this.dispatchEvent(new CustomEvent('hoversource', { bubbles: true, detail: { sourceId } }))
  }

  #updateButtons(): void {
    this.#only.disabled = this.#filter === undefined && this.#selected === undefined
    this.#only.textContent = this.#filter === undefined ? `only ${this.#selected ?? 'selected'}` : 'show all'
    this.#pause.textContent = this.paused ? 'resume' : 'pause'
    this.#pause.setAttribute('aria-pressed', String(this.paused))
  }

  #copyText(): void {
    const text = this.#log?.toText(this.#filter) ?? ''
    if (!navigator.clipboard) {
      logger.warn(LOG, 'the clipboard is not available: the log was not copied')
      return
    }
    navigator.clipboard.writeText(text).catch((error: unknown) => logger.warn(LOG, 'the log was not copied', error))
  }

  #create(row: LogRow): Shown {
    const element = document.createElement('li')
    element.className = `row ${row.direction}`
    const time = document.createElement('span')
    time.className = 'time'
    time.textContent = `${row.approximate ? '≈' : ''}${Math.round(row.at)}`
    const dir = document.createElement('span')
    dir.className = 'dir'
    dir.textContent = ARROWS[row.direction]
    const type = document.createElement('span')
    type.className = 'type'
    type.textContent = row.type
    type.title = row.type
    const detail = document.createElement('span')
    detail.className = 'detail'
    element.append(time, dir, type, detail)
    return { element, detail, signature: '' }
  }

  /** Draws the rows to show: new rows appended, dropped and filtered rows removed, changed rows redrawn. */
  #render(): void {
    if (!this.#log) return
    const rows = this.#log.rows(this.#filter)
    const grew = rows.length >= this.#rendered.length && this.#rendered.every((row, i) => rows[i] === row)
    const same = grew && rows.length === this.#rendered.length
    if (!same) {
      const keep = new Set(rows)
      for (const row of this.#rendered) {
        if (keep.has(row)) continue
        this.#shown.get(row)?.element.remove()
        this.#shown.delete(row)
      }
      const fresh = grew ? rows.slice(this.#rendered.length) : rows
      const elements = fresh.map((row) => {
        let shown = this.#shown.get(row)
        if (!shown) {
          shown = this.#create(row)
          this.#shown.set(row, shown)
        }
        return shown.element
      })
      if (grew) this.#list.append(...elements)
      else this.#list.replaceChildren(...elements)
      this.#rendered = rows
    }
    for (const row of rows) {
      const shown = this.#shown.get(row)!
      const next = signature(row)
      if (shown.signature === next) continue
      shown.signature = next
      shown.detail.textContent = detailOf(row)
      if (row.sourceId === undefined) delete shown.element.dataset['source']
      else shown.element.dataset['source'] = row.sourceId
      shown.element.classList.toggle('highlighted', this.#marked(row))
    }
    if (!same && this.#stick) this.#list.scrollTop = this.#list.scrollHeight
  }
}

if (!customElements.get('multiview-wire-log')) customElements.define('multiview-wire-log', MultiviewWireLog)

declare global {
  interface HTMLElementTagNameMap {
    'multiview-wire-log': MultiviewWireLog
  }
}
