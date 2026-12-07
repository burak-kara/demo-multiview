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
import { acceptHintOnTab, pickChannelHint } from '../../shell/channels'
import { cssTime } from '../../shell/css_time'
import {
  type ArrowKey,
  COLUMNS,
  coveredParts,
  keyed,
  type Layout,
  MAX_VIEWS,
  type Rect,
  ROWS,
  sameRect,
  stackOrder,
} from '../grid'
import { revealMask } from '../reveal'
import { element, setBox } from './dom'
import './multiview_controls'
import type { MultiviewView } from './multiview_view'
import { type ViewHit, ViewDragController } from './view_drag'

const LOG = 'MultiviewPlayer'

const ARROWS: ReadonlySet<string> = new Set<ArrowKey>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

const isArrow = (key: string): key is ArrowKey => ARROWS.has(key)

/** Keys 1 to `MAX_VIEWS`: each selects the view at that place in the layout order. */
const SELECT_KEYS: ReadonlySet<string> = new Set(Array.from({ length: MAX_VIEWS }, (_, i) => String(i + 1)))

const isSelectKey = (key: string): boolean => SELECT_KEYS.has(key)

const isRemoveKey = (key: string): boolean => key === 'Delete' || key === 'Backspace'

/** The keys the player handles; each one shows the control bar (Tab does too, see `MultiviewControls`). */
const isHandledKey = (key: string): boolean => isSelectKey(key) || isRemoveKey(key) || key === 'Escape' || isArrow(key)

/**
 * The raise reveal: the motion of the view glide, the `--glide` and `--ease-out` tokens of
 * styles.css. A missing or invalid token is logged and gives `undefined`: the reveal is cosmetic,
 * so the player then raises views with no reveal, as the timeline draws nothing without its palette.
 */
function revealTiming(element: Element): KeyframeAnimationOptions | undefined {
  const style = getComputedStyle(element)
  const easing = style.getPropertyValue('--ease-out').trim()
  if (!easing) {
    logger.error(LOG, 'the custom property --ease-out is not set: views are raised with no reveal')
    return undefined
  }
  try {
    return { duration: cssTime(style.getPropertyValue('--glide')), easing }
  } catch (error) {
    logger.error(LOG, 'the custom property --glide is not a CSS time: views are raised with no reveal', error)
    return undefined
  }
}

const MASK_PROPERTIES = ['mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-composite'] as const

const clearMask = (element: HTMLElement): void => {
  for (const property of MASK_PROPERTIES) element.style.removeProperty(property)
}

/**
 * `<multiview-player>`: the player frame, in light DOM and unstyled. It holds one to six `<multiview-view>`
 * elements in a 12×6 grid (the player sets `--columns` and `--rows` on itself, from `grid.ts`; on the
 * views it sets the box (`--x --y --w --h`, in cells), `z-index` and the `bottom-row` attribute), the
 * control bar, and the overlays. Views may overlap: the one raised last is on top (a press, a click
 * or a key 1–6 raises it). A view with a new or changed rect in `setLayout` is raised too; of those,
 * the larger lies below the smaller. `z-index` is the rank in that order, 1 to `MAX_VIEWS`.
 *
 * The player has no MOQT logic and decides nothing: pointer and key input become requests (bubbling
 * `CustomEvent`s) and the app answers with `setLayout`. Events: `layoutrequest {sourceId, rect}`,
 * `removerequest {sourceId}`, `addrequest {sourceId}`, `viewselect {sourceId}`, `resetrequest`, `retryrequest`.
 *
 * Moving or resizing a view only changes its box; its element and canvas stay. Keys 1–6 select the
 * views in the order of the layout given to `setLayout`. A `ViewDragController` turns pointer drags
 * into `layoutrequest`s.
 *
 * Children, in DOM order (so in stacking order): `views` (the isolated layer that holds the views),
 * `outline` (the drag preview), `backdrop` (the shade under the control bar), `empty`, `error` and
 * `controls` (the `<multiview-controls>` bar, documented there). Host attribute: `badges-hidden`,
 * which the bar toggles. View attribute: `bottom-row` (the view ends on the last grid row; the CSS
 * lifts its resize handle above the control bar).
 */
export class MultiviewPlayer extends HTMLElement {
  readonly #views = new Map<string, { view: MultiviewView; onRemove: () => void }>()
  readonly #viewIds = new WeakMap<MultiviewView, string>()
  #layout: Layout = new Map()
  /** Ids of the placed views, from the least to the most recently raised. Not saved. */
  #recency: string[] = []
  #stack: readonly string[] = []
  /** The running raise reveal of each view, by source id. */
  readonly #reveals = new Map<string, Animation>()
  #selected: string | undefined
  #built = false
  /** Read once, in `connectedCallback`; `undefined` when a motion token is missing or invalid. */
  #revealTiming: KeyframeAnimationOptions | undefined

  /** The views' own isolated layer: the overlays that follow it stack above the views by DOM order. */
  readonly #viewsLayer = element('div', 'views')
  readonly #controls = document.createElement('multiview-controls')
  readonly #outline = element('div', 'outline')
  readonly #backdrop = element('div', 'backdrop')
  readonly #empty = element('div', 'empty')
  readonly #emptyText = element('p', 'empty-text')
  readonly #emptyField = element('input', 'source-name')
  readonly #error = element('div', 'error')
  readonly #errorText = element('p', 'error-text')
  readonly #drag = new ViewDragController(
    this,
    this.#outline,
    (target) => this.#viewAt(target),
    (sourceId) => {
      this.focus()
      this.#raise(sourceId)
    },
    (sourceId) => this.select(sourceId),
    (sourceId, rect) => this.#dispatch('layoutrequest', { sourceId, rect }),
  )

  constructor() {
    super()
    this.addEventListener('keydown', (event) => this.#onKey(event))
  }

  connectedCallback(): void {
    // The parent goes fullscreen, not the player: the UA :fullscreen rule would force the player
    // to the screen's size and aspect ratio, and its frame must stay 16:9.
    this.#controls.fullscreenTarget = this.parentElement ?? this
    // The CSS places a view by its cell and divides by these; grid.ts is the one source of the size.
    this.style.setProperty('--columns', String(COLUMNS))
    this.style.setProperty('--rows', String(ROWS))
    if (!this.#built) {
      this.#revealTiming = revealTiming(this)
      this.#built = true
      this.setAttribute('tabindex', '0')
      this.#build()
      this.append(this.#viewsLayer, this.#outline, this.#backdrop, this.#empty, this.#error, this.#controls)
    }
  }

  /** The selected view's source id, if any. */
  get selected(): string | undefined {
    return this.#selected
  }

  /** Adds `view` as a child, for the source `sourceId`; throws at six views or a repeated id. It gets no place until `setLayout`. */
  addView(view: MultiviewView, sourceId: string): void {
    if (this.#views.size >= MAX_VIEWS) throw new Error(`The player holds at most ${MAX_VIEWS} views`)
    if (this.#views.has(sourceId)) throw new Error(`The player already has a view for ${sourceId}`)
    const onRemove = (): void => this.#dispatch('removerequest', { sourceId })
    view.addEventListener('viewremoverequest', onRemove)
    this.#views.set(sourceId, { view, onRemove })
    this.#viewIds.set(view, sourceId)
    this.#viewsLayer.append(view)
    this.#place(sourceId)
  }

  /** Removes the view of `sourceId`; the selection clears when it was selected. */
  removeView(sourceId: string): void {
    const entry = this.#views.get(sourceId)
    if (!entry) return
    this.#stopReveal(sourceId)
    entry.view.removeEventListener('viewremoverequest', entry.onRemove)
    entry.view.remove()
    this.#views.delete(sourceId)
    this.#viewIds.delete(entry.view)
    this.#drag.cancel(sourceId)
    if (this.#selected === sourceId) this.select(undefined)
  }

  /** Places each view by its box and `z-index`; a view without a rect is hidden. No view is created, moved in the DOM or re-parented. */
  setLayout(layout: Layout): void {
    // A view added to a full layout must never land under a raised one. Views placed together (a
    // restored layout) keep the smaller one on top.
    const touched = [...layout]
      .filter(([id, rect]) => {
        const old = this.#layout.get(id)
        return !old || !sameRect(old, rect)
      })
      .sort(([, a], [, b]) => b.w * b.h - a.w * a.h)
      .map(([id]) => id)
    // The mask holes are percentages of the old rect: they would stretch over the glide
    for (const id of touched) this.#stopReveal(id)
    this.#recency = [...this.#recency.filter((id) => layout.has(id) && !touched.includes(id)), ...touched]
    this.#layout = new Map(layout)
    this.#stack = stackOrder(this.#layout, this.#recency)
    for (const sourceId of this.#views.keys()) this.#place(sourceId)
  }

  /** Sets the sources the "+ view" menu offers. `full` hides the button (six views). */
  setAvailable(ids: readonly string[], full: boolean): void {
    this.#controls.setAvailable(ids, full)
  }

  /** Shows the time from the last resize to the first frame of the new rendition. */
  setSwitchDelay(ms: number, height: number): void {
    this.#controls.setSwitchDelay(ms, height)
  }

  /** Shows the empty state with `message` and a source-name field; `undefined` hides it. */
  setEmpty(message: string | undefined): void {
    this.#emptyText.textContent = message ?? ''
    this.#empty.hidden = message === undefined
  }

  /** Shows an overlay with `message` and a Retry button; `undefined` hides it. */
  setError(message: string | undefined): void {
    this.#errorText.textContent = message ?? ''
    this.#error.hidden = message === undefined
  }

  /** Selects the view of `sourceId` (and only that one), or none. */
  select(sourceId: string | undefined): void {
    const next = sourceId !== undefined && this.#views.has(sourceId) ? sourceId : undefined
    if (next !== undefined) this.#raise(next)
    if (next === this.#selected) return
    this.#selected = next
    for (const [id, { view }] of this.#views) view.selected = id === next
    this.#dispatch('viewselect', { sourceId: next })
  }

  #build(): void {
    const form = element('form', 'source-form')
    this.#emptyField.type = 'text'
    this.#emptyField.placeholder = pickChannelHint(new Set())
    acceptHintOnTab(this.#emptyField)
    // The label names the field, as the Publish card's Channel field.
    const label = element('label', 'source-label')
    label.append(element('span', 'source-label-text', 'Channel'), this.#emptyField)
    const open = element('button', 'source-open', 'Open')
    open.type = 'submit'
    form.append(label, open)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const sourceId = this.#emptyField.value.trim()
      if (sourceId) this.#dispatch('addrequest', { sourceId })
    })
    this.#empty.hidden = true
    this.#empty.append(this.#emptyText, form)

    const retry = element('button', 'retry', 'Retry')
    retry.type = 'button'
    retry.addEventListener('click', () => this.dispatchEvent(new Event('retryrequest', { bubbles: true })))
    this.#error.hidden = true
    this.#error.setAttribute('role', 'alert')
    this.#error.append(this.#errorText, retry)
  }

  /** The placed view of this player that holds `target`, for a press. */
  #viewAt(target: Element): ViewHit | undefined {
    const view = target.closest('multiview-view')
    const sourceId = view ? this.#viewIds.get(view) : undefined
    const rect = sourceId === undefined ? undefined : this.#layout.get(sourceId)
    return view && sourceId !== undefined && rect ? { sourceId, view, rect } : undefined
  }

  /** The views in layout order (the order keys 1–6 select them), then any view without a place. */
  #order(): string[] {
    return [...new Set([...this.#layout.keys(), ...this.#views.keys()])].filter((id) => this.#views.has(id))
  }

  #place(sourceId: string): void {
    const view = this.#views.get(sourceId)?.view
    const rect = this.#layout.get(sourceId)
    if (!view) return
    if (rect) {
      setBox(view, rect)
      view.hidden = false
      view.style.setProperty('z-index', String(this.#stack.indexOf(sourceId) + 1))
    } else {
      for (const property of ['--x', '--y', '--w', '--h']) view.style.removeProperty(property)
      view.hidden = true
      view.style.removeProperty('z-index')
    }
    view.toggleAttribute('bottom-row', rect !== undefined && rect.y + rect.h === ROWS)
  }

  #dispatch<K extends 'layoutrequest' | 'removerequest' | 'addrequest' | 'viewselect'>(
    type: K,
    detail: HTMLElementEventMap[K]['detail'],
  ): void {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }))
  }

  #onKey(event: KeyboardEvent): void {
    // Only the focused player acts, not a control or field inside it, nor a key another handler took
    if (event.defaultPrevented || event.target !== this || event.ctrlKey || event.metaKey || event.altKey) return
    const { key } = event
    if (isHandledKey(key)) this.#controls.wake()
    if (isSelectKey(key)) {
      const sourceId = this.#order()[Number(key) - 1]
      if (sourceId === undefined) return
      event.preventDefault()
      this.select(sourceId)
    } else if (key === 'Escape') {
      this.select(undefined)
    } else if (this.#selected !== undefined && isRemoveKey(key)) {
      event.preventDefault()
      this.#dispatch('removerequest', { sourceId: this.#selected })
    } else if (this.#selected !== undefined && isArrow(key)) {
      event.preventDefault()
      const start = this.#layout.get(this.#selected)
      if (!start) return
      const rect = keyed(start, key, event.shiftKey)
      if (!sameRect(rect, start)) this.#dispatch('layoutrequest', { sourceId: this.#selected, rect })
    }
  }

  /** Puts the view of `sourceId` on top of the others, until another view is raised. */
  #raise(sourceId: string): void {
    if (!this.#layout.has(sourceId) || this.#recency.at(-1) === sourceId) return
    const parts = coveredParts(this.#layout, this.#stack, sourceId)
    this.#recency = [...this.#recency.filter((id) => id !== sourceId), sourceId]
    this.#stack = stackOrder(this.#layout, this.#recency)
    for (const id of this.#views.keys()) this.#place(id)
    this.#reveal(sourceId, parts)
  }

  /**
   * Fades in the `parts` of the raised view that other views covered. The view as a whole keeps its
   * opacity: only its part already in sight must not dim, so a mask cuts the parts out, and they
   * come back as `--reveal` goes from 0 to 1.
   */
  #reveal(sourceId: string, parts: readonly Rect[]): void {
    const view = this.#views.get(sourceId)?.view
    const rect = this.#layout.get(sourceId)
    const timing = this.#revealTiming
    if (!view || !rect || !timing || parts.length === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    this.#stopReveal(sourceId)
    const mask = revealMask(rect, parts)
    view.style.setProperty('mask-image', mask.image)
    view.style.setProperty('mask-size', mask.size)
    view.style.setProperty('mask-position', mask.position)
    view.style.setProperty('mask-repeat', 'no-repeat')
    view.style.setProperty('mask-composite', mask.composite)
    const animation = view.animate([{ '--reveal': 0 }, { '--reveal': 1 }], timing)
    this.#reveals.set(sourceId, animation)
    // The events come after the call that caused them: by then a new reveal may own the mask
    const end = (): void => {
      if (this.#reveals.get(sourceId) !== animation) return
      this.#reveals.delete(sourceId)
      clearMask(view)
    }
    animation.addEventListener('finish', end)
    animation.addEventListener('cancel', end)
  }

  #stopReveal(sourceId: string): void {
    const animation = this.#reveals.get(sourceId)
    if (!animation) return
    this.#reveals.delete(sourceId)
    animation.cancel()
    const view = this.#views.get(sourceId)?.view
    if (view) clearMask(view)
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-player': MultiviewPlayer
  }

  /** The bubbling events of `<multiview-player>`, with their payloads. */
  interface HTMLElementEventMap {
    layoutrequest: CustomEvent<{ sourceId: string; rect: Rect }>
    removerequest: CustomEvent<{ sourceId: string }>
    addrequest: CustomEvent<{ sourceId: string }>
    viewselect: CustomEvent<{ sourceId: string | undefined }>
    resetrequest: Event
    retryrequest: Event
  }
}

if (!customElements.get('multiview-player')) customElements.define('multiview-player', MultiviewPlayer)
