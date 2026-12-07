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
import { formatRow, type LogRow, type WireLog } from '../wire_log'

const LOG = 'viewer/wire-log'
/** How near the bottom (CSS px) the list counts as scrolled to the bottom. */
const BOTTOM_REACH_PX = 4

/** A rendered row. */
interface Shown {
  element: HTMLLIElement
  time: HTMLSpanElement
  dir: HTMLSpanElement
  type: HTMLSpanElement
  detail: HTMLSpanElement
}

/**
 * `<multiview-wire-log>`: the control messages of a {@link WireLog} as rows (time with tabular figures,
 * direction, type, detail), in light DOM. The element draws when the log emits `change`, at most
 * once per animation frame for a burst of changes, and not at all while the log is quiet. The
 * list stays at the bottom unless the user scrolled up. The feed changes rows after adding them
 * (a reply's round-trip time, a REQUEST_UPDATE's source): the rows that `change` named are redrawn.
 *
 * Buttons: "only <selected>" (disabled with no selection) filters to the owner's `selected`
 * source; "pause" asks the owner to freeze the log (`pausechange {paused}`, bubbling: the owner
 * sets `log.paused` and pauses the timeline too, and the button shows the state after that);
 * "copy" puts the shown rows on the clipboard as text.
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
  /** The rows that `change` named since the last draw. */
  readonly #changed = new Set<LogRow>()
  /** Set when more rows changed than the log keeps (no frame ran): every shown row is redrawn instead. */
  #allDirty = false
  #rendered: readonly LogRow[] = []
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
      this.dispatchEvent(new CustomEvent('pausechange', { bubbles: true, detail: { paused: !this.paused } }))
      // The owner has set `log.paused` by now: show it, and draw the rows it releases.
      this.#updateButtons()
      this.#render()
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
    this.#log?.on('change', this.#onChange)
    this.#render()
  }

  disconnectedCallback(): void {
    this.#log?.off('change', this.#onChange)
    cancelAnimationFrame(this.#frame)
    this.#frame = 0
  }

  get log(): WireLog | undefined {
    return this.#log
  }

  set log(log: WireLog | undefined) {
    if (this.isConnected) this.#log?.off('change', this.#onChange)
    this.#log = log
    if (this.isConnected) log?.on('change', this.#onChange)
    this.#updateButtons()
    if (this.isConnected) this.#render()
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

  /** Shows the pause state of the log: the button follows `log.paused`, and rows it released are drawn. The owner sets `log.paused`. */
  set paused(_paused: boolean) {
    this.#updateButtons()
    if (this.isConnected) this.#render()
  }

  /** Shows only the rows of `sourceId`; `undefined` shows all rows. */
  filter(sourceId: string | undefined): void {
    this.#filter = sourceId
    this.#updateButtons()
    if (this.isConnected) this.#render()
  }

  /** Marks the rows of `sourceId` (hovered or selected in another panel); `undefined` clears it. */
  highlight(sourceId: string | undefined): void {
    if (sourceId === this.#highlighted) return
    this.#highlighted = sourceId
    for (const [row, { element }] of this.#shown) element.classList.toggle('highlighted', this.#marked(row))
  }

  /** A row was added or changed: draws it in the next animation frame, once for a burst. */
  readonly #onChange = (row: LogRow): void => {
    this.#changed.add(row)
    if (this.#changed.size > (this.#log?.limit ?? 0)) {
      this.#changed.clear()
      this.#allDirty = true
    }
    if (this.#frame) return
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0
      this.#render()
    })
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
    // Only a secure context has a clipboard: the DOM types do not say so
    const clipboard = navigator.clipboard as Clipboard | undefined
    if (!clipboard) {
      logger.warn(LOG, 'the clipboard is not available: the log was not copied')
      return
    }
    clipboard.writeText(text).catch((error: unknown) => logger.warn(LOG, 'the log was not copied', error))
  }

  #create(row: LogRow): Shown {
    const element = document.createElement('li')
    const time = document.createElement('span')
    time.className = 'time'
    const dir = document.createElement('span')
    dir.className = 'dir'
    const type = document.createElement('span')
    type.className = 'type'
    const detail = document.createElement('span')
    detail.className = 'detail'
    element.append(time, dir, type, detail)
    const shown = { element, time, dir, type, detail }
    this.#shown.set(row, shown)
    this.#draw(row, shown)
    return shown
  }

  /** Writes a row's fields into its element. */
  #draw(row: LogRow, { element, time, dir, type, detail }: Shown): void {
    const parts = formatRow(row)
    element.className = `row ${row.direction}`
    time.textContent = parts.time
    dir.textContent = parts.arrow
    type.textContent = parts.type
    type.title = parts.type
    detail.textContent = parts.detail
    if (row.sourceId === undefined) delete element.dataset['source']
    else element.dataset['source'] = row.sourceId
    element.classList.toggle('highlighted', this.#marked(row))
  }

  /**
   * Draws the rows to show. Rows that left the head of the log are removed from the head of the
   * list and new rows are appended; a different set (a filter, another log) is drawn anew.
   * Then the changed rows are redrawn.
   */
  #render(): void {
    const changed = this.#allDirty ? [...this.#shown.keys()] : [...this.#changed]
    this.#changed.clear()
    this.#allDirty = false
    if (!this.#log) return
    const rows = this.#log.rows(this.#filter)
    const present = new Set(rows)
    const firstKept = this.#rendered.findIndex((row) => present.has(row))
    const dropped = firstKept < 0 ? this.#rendered.length : firstKept
    const kept = this.#rendered.slice(dropped)
    const appends = kept.length <= rows.length && kept.every((row, i) => rows[i] === row)
    const unchanged = appends && dropped === 0 && kept.length === rows.length
    if (!unchanged) {
      if (appends) {
        for (const row of this.#rendered.slice(0, dropped)) {
          this.#list.firstElementChild?.remove()
          this.#shown.delete(row)
        }
        this.#list.append(...rows.slice(kept.length).map((row) => this.#create(row).element))
      } else {
        for (const row of this.#rendered) if (!present.has(row)) this.#shown.delete(row)
        this.#list.replaceChildren(...rows.map((row) => (this.#shown.get(row) ?? this.#create(row)).element))
      }
      this.#rendered = rows
    }
    for (const row of changed) {
      const shown = this.#shown.get(row)
      if (shown) this.#draw(row, shown)
    }
    if (!unchanged && this.#stick) this.#list.scrollTop = this.#list.scrollHeight
  }
}

if (!customElements.get('multiview-wire-log')) customElements.define('multiview-wire-log', MultiviewWireLog)

declare global {
  interface HTMLElementTagNameMap {
    'multiview-wire-log': MultiviewWireLog
  }

  /** The bubbling events of `<multiview-wire-log>`, with their payloads. */
  interface HTMLElementEventMap {
    hoversource: CustomEvent<{ sourceId: string | undefined }>
    pausechange: CustomEvent<{ paused: boolean }>
  }
}
