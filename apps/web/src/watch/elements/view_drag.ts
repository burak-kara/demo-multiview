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

import { COLUMNS, dragged, type Rect, ROWS, sameRect } from '../grid'
import { setBox } from './dom'

/** Pointer travel, in px, before a press becomes a drag. */
const DRAG_THRESHOLD = 4

/** The view under a press: its source, its element and its rect. */
export interface ViewHit {
  readonly sourceId: string
  readonly view: HTMLElement
  readonly rect: Rect
}

/** A pressed pointer: a drag once it has travelled `DRAG_THRESHOLD`. */
interface Press {
  readonly sourceId: string
  readonly mode: 'move' | 'resize'
  readonly pointerId: number
  readonly startX: number
  readonly startY: number
  readonly rect: Rect
  dragging: boolean
}

/**
 * Moves and resizes views with the pointer on `host`, a frame of `COLUMNS`×`ROWS` cells. A press on a
 * view (found by `viewAt`) raises it; a press on its `.resize-handle` resizes it, and a press on its
 * `.remove` button starts nothing. A press that travels `DRAG_THRESHOLD` px becomes a drag: `outline`
 * previews the rect in whole cells, and the release requests that rect unless it is unchanged. A
 * release without travel selects the view. A cancelled press (`pointercancel` or `cancel`) requests
 * nothing.
 */
export class ViewDragController {
  readonly #host: HTMLElement
  readonly #outline: HTMLElement
  readonly #viewAt: (target: Element) => ViewHit | undefined
  readonly #onRaise: (id: string) => void
  readonly #onSelect: (id: string) => void
  readonly #onRequest: (id: string, rect: Rect) => void
  #press: Press | undefined

  constructor(
    host: HTMLElement,
    outline: HTMLElement,
    viewAt: (target: Element) => ViewHit | undefined,
    onRaise: (id: string) => void,
    onSelect: (id: string) => void,
    onRequest: (id: string, rect: Rect) => void,
  ) {
    this.#host = host
    this.#outline = outline
    this.#viewAt = viewAt
    this.#onRaise = onRaise
    this.#onSelect = onSelect
    this.#onRequest = onRequest
    // The preview shows only during a drag, and only to the eye
    this.#outline.hidden = true
    this.#outline.setAttribute('aria-hidden', 'true')
    host.addEventListener('pointerdown', (event) => this.#onPointerDown(event))
    host.addEventListener('pointermove', (event) => this.#onPointerMove(event))
    host.addEventListener('pointerup', (event) => this.#onPointerUp(event))
    host.addEventListener('pointercancel', (event) => this.#onPointerCancel(event))
  }

  /** Ends the press and hides the preview, with no request: any press, or only one on `sourceId`. */
  cancel(sourceId?: string): void {
    if (!this.#press || (sourceId !== undefined && this.#press.sourceId !== sourceId)) return
    this.#press = undefined
    this.#outline.hidden = true
  }

  #onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.#press || !(event.target instanceof Element)) return
    if (event.target.closest('.remove')) return
    const hit = this.#viewAt(event.target)
    if (!hit) return
    this.#onRaise(hit.sourceId)
    hit.view.setPointerCapture(event.pointerId)
    this.#press = {
      sourceId: hit.sourceId,
      mode: event.target.closest('.resize-handle') ? 'resize' : 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rect: hit.rect,
      dragging: false,
    }
  }

  #onPointerMove(event: PointerEvent): void {
    const press = this.#press
    if (!press || event.pointerId !== press.pointerId) return
    const dx = event.clientX - press.startX
    const dy = event.clientY - press.startY
    if (!press.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    press.dragging = true
    setBox(this.#outline, this.#preview(press, dx, dy))
    this.#outline.hidden = false
  }

  #onPointerUp(event: PointerEvent): void {
    const press = this.#press
    if (!press || event.pointerId !== press.pointerId) return
    this.cancel()
    if (!press.dragging) {
      this.#onSelect(press.sourceId)
      return
    }
    const rect = this.#preview(press, event.clientX - press.startX, event.clientY - press.startY)
    if (!sameRect(rect, press.rect)) this.#onRequest(press.sourceId, rect)
  }

  #onPointerCancel(event: PointerEvent): void {
    if (event.pointerId === this.#press?.pointerId) this.cancel()
  }

  /** The press's rect after a pointer travel of `dx`, `dy` px, snapped to whole cells. */
  #preview(press: Press, dx: number, dy: number): Rect {
    const frame = this.#host.getBoundingClientRect()
    if (frame.width === 0 || frame.height === 0) return press.rect
    const dCol = Math.round(dx / (frame.width / COLUMNS))
    const dRow = Math.round(dy / (frame.height / ROWS))
    return dragged(press.rect, press.mode, dCol, dRow)
  }
}
