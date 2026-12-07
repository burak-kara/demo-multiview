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

import type { IconNode } from 'lucide'
import { logger } from 'moqtail/util'
import { acceptHintOnTab, pickChannelHint } from '../../shell/channels'
import {
  type ArrowKey,
  COLUMNS,
  coveredParts,
  dragged,
  keyed,
  type Layout,
  MAX_VIEWS,
  type Rect,
  ROWS,
  stackOrder,
} from '../grid'
import { revealMask } from '../reveal'
import { FullscreenEnter, FullscreenExit, icon, Plus, RotateCcw, Tag } from '../../shell/icons'
import type { MultiviewView } from './multiview_view'

const LOG = 'MultiviewPlayer'

/** Pointer travel, in px, before a press becomes a drag. */
const DRAG_THRESHOLD = 4

/** Time, in ms, the control bar stays shown after the last pointer, key or delay activity. */
const CONTROLS_IDLE_MS = 3000

const ARROWS: ReadonlySet<string> = new Set<ArrowKey>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

const isArrow = (key: string): key is ArrowKey => ARROWS.has(key)

const isSelectKey = (key: string): boolean => /^[1-6]$/.test(key)

const isRemoveKey = (key: string): boolean => key === 'Delete' || key === 'Backspace'

/** The keys the player handles; each one shows the control bar (Tab does too, see `#onKey`). */
const isHandledKey = (key: string): boolean => isSelectKey(key) || isRemoveKey(key) || key === 'Escape' || isArrow(key)

/** The box in grid cells as unitless custom properties; the CSS turns them into a position it can animate. */
const setBox = (element: HTMLElement, { x, y, w, h }: Rect): void => {
  for (const [property, value] of [
    ['--x', x],
    ['--y', y],
    ['--w', w],
    ['--h', h],
  ] as const) {
    element.style.setProperty(property, String(value))
  }
}

/** The raise reveal: the motion of the view glide (styles.css). */
const REVEAL_TIMING: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0, 0, 0.2, 1)' }

const MASK_PROPERTIES = ['mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-composite'] as const

const clearMask = (element: HTMLElement): void => {
  for (const property of MASK_PROPERTIES) element.style.removeProperty(property)
}

const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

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

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** An icon-only button, as in the MOQtail player's control bar: `label` names it and is its tooltip. */
function iconButton(className: string, label: string, node: IconNode): HTMLButtonElement {
  const button = element('button', className)
  button.type = 'button'
  button.setAttribute('aria-label', label)
  button.title = label
  button.append(icon(node))
  return button
}

/**
 * `<multiview-player>`: the player frame, in light DOM and unstyled. It holds one to six `<multiview-view>`
 * elements in a 12×6 grid (the CSS makes the host a grid; the player sets the box (`--x --y --w --h`, in cells),
 * `z-index` and the `bottom-row` attribute on the views, and the box on the outline), the control bar,
 * and the empty and error overlays. Views may overlap: the one raised last is on top (a press, a click or a
 * key 1–6 raises it). A view with a new or changed rect in `setLayout` is raised too; of those,
 * the larger lies below the smaller.
 * `z-index` is the rank in that order, 1 to `MAX_VIEWS`.
 *
 * The player has no MOQT logic and decides nothing: pointer and key input become requests (bubbling
 * `CustomEvent`s) and the app answers with `setLayout`. Events: `layoutrequest {sourceId, rect}`,
 * `removerequest {sourceId}`, `addrequest {sourceId}`, `viewselect {sourceId}`,
 * `resetrequest`, `retryrequest`.
 *
 * Moving or resizing a view only changes its box; its element and canvas stay. Keys 1–6
 * select the views in the order of the layout given to `setLayout`.
 *
 * Children, by class: `controls` (with `live`, `delay`, `badges`, `reset`, `add`, `add-menu`,
 * `fullscreen`), `outline` (the drag preview), `empty` and `error`. Host attributes:
 * `badges-hidden` and `controls-idle` (the control bar is hidden: 3 s without activity, or the
 * pointer left the frame; and no keyboard focus in the bar, and no open menu). The
 * fullscreen button toggles fullscreen of the player's parent element (its wrapper).
 *
 * View attribute: `bottom-row` (the view ends on the last grid row; the CSS lifts its resize
 * handle above the control bar).
 */
export class MultiviewPlayer extends HTMLElement {
  readonly #views = new Map<string, { view: MultiviewView; onRemove: () => void }>()
  #layout: Layout = new Map()
  /** Ids of the placed views, from the least to the most recently raised. Not saved. */
  #recency: string[] = []
  #stack: readonly string[] = []
  /** The running raise reveal of each view, by source id. */
  readonly #reveals = new Map<string, Animation>()
  #selected: string | undefined
  #press: Press | undefined
  #available: readonly string[] = []
  #built = false
  #awake = false
  #focusInBar = false
  #idleTimer: ReturnType<typeof setTimeout> | undefined

  readonly #controls = element('div', 'controls')
  readonly #delay = element('span', 'delay')
  readonly #badges = iconButton('badges', 'Badges', Tag)
  readonly #fullscreen = iconButton('fullscreen', 'Fullscreen', FullscreenEnter)
  readonly #add = iconButton('add', 'Add view', Plus)
  readonly #menu = element('div', 'add-menu')
  readonly #outline = element('div', 'outline')
  readonly #empty = element('div', 'empty')
  readonly #emptyText = element('p', 'empty-text')
  readonly #emptyField = element('input', 'source-name')
  readonly #error = element('div', 'error')
  readonly #errorText = element('p', 'error-text')

  // The parent goes fullscreen, not the player: the UA :fullscreen rule would force the player
  // to the screen's size and aspect ratio, and its frame must stay 16:9.
  get #fullscreenTarget(): HTMLElement {
    return this.parentElement ?? this
  }

  // Esc and the browser UI leave fullscreen without a click: the label follows the document
  readonly #onFullscreenChange = (): void => {
    const on = document.fullscreenElement === this.#fullscreenTarget
    const label = on ? 'Exit fullscreen' : 'Fullscreen'
    this.#fullscreen.setAttribute('aria-label', label)
    this.#fullscreen.title = label
    this.#fullscreen.replaceChildren(icon(on ? FullscreenExit : FullscreenEnter))
  }

  constructor() {
    super()
    this.addEventListener('keydown', (event) => this.#onKey(event))
    this.addEventListener('pointerdown', (event) => this.#onPointerDown(event))
    this.addEventListener('pointerenter', () => this.#wake())
    this.addEventListener('pointerdown', () => this.#wake())
    this.addEventListener('pointermove', () => this.#wake())
    this.addEventListener('pointerleave', (event) => this.#onPointerLeave(event))
    this.addEventListener('focusin', (event) => this.#onFocusIn(event.target))
    this.addEventListener('focusout', () => this.#setFocusInBar(false))
    this.addEventListener('pointermove', (event) => this.#onPointerMove(event))
    this.addEventListener('pointerup', (event) => this.#onPointerUp(event))
    this.addEventListener('pointercancel', (event) => this.#onPointerCancel(event))
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#built = true
      this.setAttribute('tabindex', '0')
      this.#build()
      this.#renderMenu()
      this.append(this.#outline, this.#empty, this.#error, this.#controls)
    }
    document.addEventListener('fullscreenchange', this.#onFullscreenChange)
    this.#onFullscreenChange()
    // The bar starts shown, so the user sees it
    this.#wake()
  }

  disconnectedCallback(): void {
    // The listeners are on the document: do not leave them behind
    document.removeEventListener('fullscreenchange', this.#onFullscreenChange)
    this.#closeMenu()
    // Removing a focused element may fire no focusout
    this.#focusInBar = false
    clearTimeout(this.#idleTimer)
    this.#idleTimer = undefined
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
    view.addEventListener('removerequest', onRemove)
    this.#views.set(sourceId, { view, onRemove })
    this.append(view)
    this.#place(sourceId)
  }

  /** Removes the view of `sourceId`; the selection clears when it was selected. */
  removeView(sourceId: string): void {
    const entry = this.#views.get(sourceId)
    if (!entry) return
    this.#stopReveal(sourceId)
    entry.view.removeEventListener('removerequest', entry.onRemove)
    entry.view.remove()
    this.#views.delete(sourceId)
    if (this.#press?.sourceId === sourceId) {
      this.#press = undefined
      this.#outline.hidden = true
    }
    if (this.#selected === sourceId) this.select(undefined)
  }

  /** Places each view by its box and `z-index`; a view without a rect is hidden. No view is created, moved in the DOM or re-parented. */
  setLayout(layout: Layout): void {
    // A view added to a full layout must never land under a raised one. Views placed together (a
    // restored layout) keep the smaller one on top.
    const touched = [...layout]
      .filter(([id, rect]) => {
        const old = this.#layout.get(id)
        return !old || !same(old, rect)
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

  /**
   * Sets the sources the "+ view" menu offers. `full` hides the button (six views).
   */
  setAvailable(ids: readonly string[], full: boolean): void {
    this.#available = [...ids]
    this.#add.toggleAttribute('hidden', full)
    if (full) this.#closeMenu()
    this.#renderMenu()
  }

  /** Shows the time from the last resize to the first frame of the new rendition. */
  setSwitchDelay(ms: number, height: number): void {
    const text = `last resize → first ${height}p frame: ${(ms / 1000).toFixed(2)} s`
    this.#delay.textContent = text
    this.#delay.title = text
    this.#delay.hidden = false
    this.#wake()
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
    const live = element('span', 'live', 'LIVE')
    this.#delay.hidden = true

    this.#badges.setAttribute('aria-pressed', 'true')
    this.#badges.addEventListener('click', () => {
      const hidden = this.toggleAttribute('badges-hidden')
      this.#badges.setAttribute('aria-pressed', String(!hidden))
    })

    const reset = iconButton('reset', 'Reset layout', RotateCcw)
    reset.addEventListener('click', () => this.#dispatch('resetrequest'))

    this.#add.setAttribute('aria-haspopup', 'true')
    this.#add.setAttribute('aria-expanded', 'false')
    this.#add.addEventListener('click', () => (this.#menu.hidden ? this.#openMenu() : this.#closeMenu()))
    this.#menu.hidden = true

    this.#fullscreen.addEventListener('click', () => {
      const target = this.#fullscreenTarget
      if (document.fullscreenElement === target) {
        document.exitFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen exit was refused', error))
      } else {
        target.requestFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen was refused', error))
      }
    })

    this.#controls.append(live, this.#delay, this.#badges, reset, this.#add, this.#menu, this.#fullscreen)

    this.#outline.hidden = true
    this.#outline.setAttribute('aria-hidden', 'true')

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
    retry.addEventListener('click', () => this.#dispatch('retryrequest'))
    this.#error.hidden = true
    this.#error.setAttribute('role', 'alert')
    this.#error.append(this.#errorText, retry)
  }

  #openMenu(): void {
    this.#menu.hidden = false
    this.#add.setAttribute('aria-expanded', 'true')
    document.addEventListener('pointerdown', this.#onOutsidePress)
    this.#syncIdle()
  }

  #closeMenu(): void {
    this.#menu.hidden = true
    this.#add.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', this.#onOutsidePress)
    this.#syncIdle()
  }

  /** Shows the control bar and restarts the idle timer. */
  #wake(): void {
    this.#awake = true
    clearTimeout(this.#idleTimer)
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined
      this.#awake = false
      this.#syncIdle()
    }, CONTROLS_IDLE_MS)
    this.#syncIdle()
  }

  /**
   * The pointer left the frame: the bar hides at once, unless focus or the menu holds it. A touch
   * pointer leaves right after a tap, so it keeps the idle timer instead.
   */
  #onPointerLeave(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    clearTimeout(this.#idleTimer)
    this.#idleTimer = undefined
    this.#awake = false
    this.#syncIdle()
  }

  /**
   * Focus arrived: the bar shows, so that a keyboard user can see the control that gets focus (a
   * hidden bar is out of the tab order, and Tab wakes it first). Only keyboard focus (`:focus-visible`)
   * inside the bar holds it: a button focused by a click does not keep the bar after the pointer leaves.
   */
  #onFocusIn(target: EventTarget | null): void {
    this.#wake()
    this.#setFocusInBar(
      target instanceof Element && this.#controls.contains(target) && target.matches(':focus-visible'),
    )
  }

  #setFocusInBar(inBar: boolean): void {
    this.#focusInBar = inBar
    this.#syncIdle()
  }

  /** The bar is hidden when nothing holds it: recent activity, focus inside it, an open menu. */
  #syncIdle(): void {
    this.toggleAttribute('controls-idle', !(this.#awake || this.#focusInBar || !this.#menu.hidden))
  }

  /** Closes the open menu on a press outside the menu and its button. */
  readonly #onOutsidePress = (event: PointerEvent): void => {
    const { target } = event
    if (target instanceof Node && (this.#menu.contains(target) || this.#add.contains(target))) return
    this.#closeMenu()
  }

  #renderMenu(): void {
    if (this.#available.length === 0) {
      this.#menu.replaceChildren(element('p', 'add-note', 'No other source is announced'))
      return
    }
    this.#menu.replaceChildren(
      ...this.#available.map((sourceId) => {
        const option = element('button', 'add-option', sourceId)
        option.type = 'button'
        // A long name ends with an ellipsis in the menu: the title keeps the whole name
        option.title = sourceId
        option.addEventListener('click', () => {
          this.#closeMenu()
          this.#dispatch('addrequest', { sourceId })
        })
        return option
      }),
    )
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

  #dispatch(type: string, detail?: object): void {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }))
  }

  #onKey(event: KeyboardEvent): void {
    // A hidden bar is out of the tab order: show it before the focus moves into it
    if (event.key === 'Tab') this.#wake()
    // Escape closes the open menu, whichever of its controls has the focus
    if (event.key === 'Escape' && !this.#menu.hidden) {
      this.#wake()
      this.#closeMenu()
      this.#add.focus()
      return
    }
    // Only the focused player acts: not a control or the source-name field inside it.
    if (event.target !== this || event.ctrlKey || event.metaKey || event.altKey) return
    const { key } = event
    if (isHandledKey(key)) this.#wake()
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
      if (!same(rect, start)) this.#dispatch('layoutrequest', { sourceId: this.#selected, rect })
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
    if (!view || !rect || parts.length === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    this.#stopReveal(sourceId)
    const mask = revealMask(rect, parts)
    view.style.setProperty('mask-image', mask.image)
    view.style.setProperty('mask-size', mask.size)
    view.style.setProperty('mask-position', mask.position)
    view.style.setProperty('mask-repeat', 'no-repeat')
    view.style.setProperty('mask-composite', mask.composite)
    const animation = view.animate([{ '--reveal': 0 }, { '--reveal': 1 }], REVEAL_TIMING)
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

  #onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.#press || !(event.target instanceof Element)) return
    if (event.target.closest('.remove')) return
    const view = event.target.closest('multiview-view')
    const sourceId = [...this.#views].find(([, entry]) => entry.view === view)?.[0]
    const rect = sourceId === undefined ? undefined : this.#layout.get(sourceId)
    if (!view || sourceId === undefined || !rect) return
    this.focus()
    this.#raise(sourceId)
    view.setPointerCapture(event.pointerId)
    this.#press = {
      sourceId,
      mode: event.target.closest('.resize-handle') ? 'resize' : 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rect,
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
    this.#press = undefined
    this.#outline.hidden = true
    if (!press.dragging) {
      this.select(press.sourceId)
      return
    }
    const rect = this.#preview(press, event.clientX - press.startX, event.clientY - press.startY)
    if (!same(rect, press.rect)) this.#dispatch('layoutrequest', { sourceId: press.sourceId, rect })
  }

  #onPointerCancel(event: PointerEvent): void {
    if (event.pointerId !== this.#press?.pointerId) return
    this.#press = undefined
    this.#outline.hidden = true
  }

  /** The press's rect after a pointer travel of `dx`, `dy` px, snapped to whole cells. */
  #preview(press: Press, dx: number, dy: number): Rect {
    const frame = this.getBoundingClientRect()
    if (frame.width === 0 || frame.height === 0) return press.rect
    const dCol = Math.round(dx / (frame.width / COLUMNS))
    const dRow = Math.round(dy / (frame.height / ROWS))
    return dragged(press.rect, press.mode, dCol, dRow)
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-player': MultiviewPlayer
  }
}

if (!customElements.get('multiview-player')) customElements.define('multiview-player', MultiviewPlayer)
