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
import { FullscreenEnter, FullscreenExit, icon, Plus, RotateCcw, Tag } from '../../shell/icons'
import { element, iconButton } from './dom'

const LOG = 'MultiviewControls'

/** Time, in ms, the control bar stays shown after the last pointer, key or delay activity. */
const CONTROLS_IDLE_MS = 3000

/** Counts the control bars, so that each bar's + button and menu get their own ids. */
let barCount = 0

/**
 * `<multiview-controls>`: the player's control bar, in light DOM and unstyled; it carries the
 * `controls` class. Children, by class: `live`, `delay`, `badges`, `reset`, `add`, `add-menu` and
 * `fullscreen`. Events (bubbling `CustomEvent`s): `addrequest {sourceId}` (a source chosen in the
 * "+ view" menu) and `resetrequest`. The badges button toggles `badges-hidden` on the enclosing
 * `<multiview-player>` (the host); the fullscreen button toggles fullscreen of `fullscreenTarget`.
 *
 * The "+ view" menu is a popover menu, as in the Modern Web Guidance `menu` guide: the + button
 * opens it with `command="toggle-popover"`, and the browser closes it on Escape and on a press
 * outside. Its `add-items` list has `focusgroup="menu nomemory"`; where the browser has no
 * focusgroup, the bar sets the menu roles and moves focus with the arrow keys itself.
 *
 * Attribute: `controls-idle`, while the bar is hidden: 3 s without activity, or the pointer left
 * the host; and no keyboard focus in the bar, and no open menu. Activity is a pointer, focus or Tab
 * on the host, a new switch delay, or `wake()`.
 */
export class MultiviewControls extends HTMLElement {
  /** The element the fullscreen button puts in fullscreen; the player sets it. */
  fullscreenTarget: HTMLElement = this
  #available: readonly string[] = []
  #built = false
  #awake = false
  #focusInBar = false
  #idleTimer: ReturnType<typeof setTimeout> | undefined
  /** Aborts the host and document listeners of the current connection. */
  #connection: AbortController | undefined
  /** No native focusgroup: the bar sets the menu roles and handles ArrowUp and ArrowDown. */
  #focusgroupFallback = false
  /** The last press on the + button was a pointer's: the open it gives keeps focus on the button. */
  #pointerPress = false
  /** The next open came from the keyboard: focus enters the menu. */
  #enterOnOpen = false

  readonly #delay = element('span', 'delay')
  readonly #badges = iconButton('badges', 'Badges', Tag)
  readonly #fullscreen = iconButton('fullscreen', 'Fullscreen', FullscreenEnter)
  readonly #add = iconButton('add', 'Add view', Plus)
  /** The popover. */
  readonly #menu = element('div', 'add-menu')
  /** The menu list in the popover; out of it while no source is announced. */
  readonly #items = element('div', 'add-items')

  /** The player the bar belongs to: its pointer, focus and keys are the bar's activity. */
  get #host(): HTMLElement {
    return this.closest('multiview-player') ?? this
  }

  get #menuOpen(): boolean {
    return this.#menu.matches(':popover-open')
  }

  // Esc and the browser UI leave fullscreen without a click: the label follows the document
  readonly #onFullscreenChange = (): void => {
    const on = document.fullscreenElement === this.fullscreenTarget
    const label = on ? 'Exit fullscreen' : 'Fullscreen'
    this.#fullscreen.setAttribute('aria-label', label)
    this.#fullscreen.title = label
    this.#fullscreen.replaceChildren(icon(on ? FullscreenExit : FullscreenEnter))
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#built = true
      this.#build()
    }
    const host = this.#host
    this.#connection = new AbortController()
    const { signal } = this.#connection
    host.addEventListener('pointerenter', () => this.wake(), { signal })
    host.addEventListener('pointerdown', () => this.wake(), { signal })
    host.addEventListener('pointermove', () => this.wake(), { signal })
    host.addEventListener('pointerleave', (event) => this.#onPointerLeave(event), { signal })
    host.addEventListener('focusin', (event) => this.#onFocusIn(event.target), { signal })
    host.addEventListener('focusout', () => this.#setFocusInBar(false), { signal })
    // In the capture phase: Tab shows the bar before the focus moves
    host.addEventListener('keydown', (event) => this.#onKey(event), { capture: true, signal })
    // Focus outside the menu and its button closes the menu
    document.addEventListener('focusin', (event) => this.#onDocumentFocus(event.target), { signal })
    document.addEventListener('fullscreenchange', this.#onFullscreenChange, { signal })
    this.#onFullscreenChange()
    // The bar starts shown, so the user sees it
    this.wake()
  }

  disconnectedCallback(): void {
    // The listeners are on the host and the document: do not leave them behind
    this.#connection?.abort()
    this.#connection = undefined
    // Removal hid the popover without a toggle event: the button and the idle state follow here
    this.#syncMenu()
    // Removing a focused element may fire no focusout
    this.#focusInBar = false
    clearTimeout(this.#idleTimer)
    this.#idleTimer = undefined
  }

  /**
   * Sets the sources the "+ view" menu offers. `full` hides the button (six views).
   */
  setAvailable(ids: readonly string[], full: boolean): void {
    this.#available = [...ids]
    this.#add.toggleAttribute('hidden', full)
    if (full) this.#hideMenu()
    this.#renderMenu()
  }

  /** Shows the time from the last resize to the first frame of the new rendition. */
  setSwitchDelay(ms: number, height: number): void {
    const text = `last resize → first ${height}p frame: ${(ms / 1000).toFixed(2)} s`
    this.#delay.textContent = text
    this.#delay.title = text
    this.#delay.hidden = false
    this.wake()
  }

  /** Shows the control bar and restarts the idle timer. */
  wake(): void {
    this.#awake = true
    clearTimeout(this.#idleTimer)
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined
      this.#awake = false
      this.#syncIdle()
    }, CONTROLS_IDLE_MS)
    this.#syncIdle()
  }

  #build(): void {
    this.classList.add('controls')
    const live = element('span', 'live', 'LIVE')
    this.#delay.hidden = true

    this.#badges.setAttribute('aria-pressed', 'true')
    this.#badges.addEventListener('click', () => {
      const hidden = this.#host.toggleAttribute('badges-hidden')
      this.#badges.setAttribute('aria-pressed', String(!hidden))
    })

    const reset = iconButton('reset', 'Reset layout', RotateCcw)
    reset.addEventListener('click', () => this.dispatchEvent(new Event('resetrequest', { bubbles: true })))

    this.#buildMenu()

    this.#fullscreen.addEventListener('click', () => {
      const target = this.fullscreenTarget
      if (document.fullscreenElement === target) {
        document.exitFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen exit was refused', error))
      } else {
        target.requestFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen was refused', error))
      }
    })

    // The menu right after its button: browsers then add no implicit aria-details
    this.append(live, this.#delay, this.#badges, reset, this.#add, this.#menu, this.#fullscreen)
  }

  /** The + button and its popover menu. The browser opens and closes the menu; the bar moves focus. */
  #buildMenu(): void {
    barCount += 1
    this.#add.id = `mv-add-${barCount}`
    this.#menu.id = `mv-add-menu-${barCount}`
    this.#add.setAttribute('commandfor', this.#menu.id)
    this.#add.setAttribute('command', 'toggle-popover')
    this.#add.setAttribute('aria-haspopup', 'menu')
    this.#add.setAttribute('aria-expanded', 'false')
    this.#add.addEventListener('pointerdown', () => {
      this.#pointerPress = true
    })
    // The browser toggles the menu on the click; the bar only records how the menu opens
    this.#add.addEventListener('click', () => {
      this.#enterOnOpen = !this.#pointerPress
      this.#pointerPress = false
    })
    this.#add.addEventListener('keydown', (event) => this.#onAddKey(event))

    this.#menu.setAttribute('popover', 'auto')
    this.#menu.addEventListener('toggle', () => this.#onToggle())

    this.#focusgroupFallback = !('focusGroup' in HTMLElement.prototype)
    this.#items.setAttribute('focusgroup', 'menu nomemory')
    this.#items.setAttribute('aria-labelledby', this.#add.id)
    if (this.#focusgroupFallback) this.#items.setAttribute('role', 'menu')
    this.#items.addEventListener('keydown', (event) => this.#onMenuKey(event), { capture: true })
    this.#items.addEventListener('pointermove', (event) => this.#onItemPointer(event.target))
    this.#renderMenu()
  }

  #renderMenu(): void {
    if (this.#available.length === 0) {
      this.#menu.replaceChildren(element('p', 'add-note', 'No other source is announced'))
      return
    }
    this.#items.replaceChildren(
      ...this.#available.map((sourceId) => {
        const option = element('button', 'add-option', sourceId)
        option.type = 'button'
        if (this.#focusgroupFallback) option.setAttribute('role', 'menuitem')
        // A long name ends with an ellipsis in the menu: the title keeps the whole name
        option.title = sourceId
        option.addEventListener('click', () => {
          this.#hideMenu()
          this.#addRequest(sourceId)
        })
        return option
      }),
    )
    this.#menu.replaceChildren(this.#items)
  }

  #options(): HTMLButtonElement[] {
    return [...this.#items.querySelectorAll<HTMLButtonElement>('.add-option')]
  }

  /** Closes the menu, with the focus back on the + button. */
  #hideMenu(): void {
    if (!this.#menuOpen) return
    this.#add.focus()
    this.#menu.hidePopover()
  }

  /**
   * The menu opened or closed. A keyboard open moves focus to the first item; a pointer open keeps
   * it on the + button, so that ArrowDown still enters the menu.
   */
  #onToggle(): void {
    this.#syncMenu()
    if (!this.#menuOpen) return
    const enter = this.#enterOnOpen
    this.#enterOnOpen = false
    const first = enter ? this.#options()[0] : undefined
    ;(first ?? this.#add).focus()
  }

  /** `aria-expanded` and the idle state follow the menu. */
  #syncMenu(): void {
    this.#add.setAttribute('aria-expanded', String(this.#menuOpen))
    this.#syncIdle()
  }

  /** ArrowDown on the + button opens the menu (with a click, as Enter does) and focuses its first item. */
  #onAddKey(event: KeyboardEvent): void {
    this.#pointerPress = false
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    if (this.#menuOpen) this.#options()[0]?.focus()
    else this.#add.click()
  }

  /**
   * Keys in the menu: Home and End go to the first and last item; without native focusgroup,
   * ArrowUp and ArrowDown go to the previous and next item, wrapping. Tab closes the menu and goes
   * on from the + button. Escape is the browser's: it closes the menu and puts focus back.
   */
  #onMenuKey(event: KeyboardEvent): void {
    const { key } = event
    if (key === 'Tab') {
      this.#hideMenu()
      return
    }
    const items = this.#options()
    const current = items.findIndex((item) => item === document.activeElement)
    if (current < 0) return
    let next: number
    if (key === 'Home') next = 0
    else if (key === 'End') next = items.length - 1
    else if (this.#focusgroupFallback && (key === 'ArrowDown' || key === 'ArrowUp'))
      next = (current + (key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
    else return
    event.preventDefault()
    event.stopImmediatePropagation()
    items[next]?.focus({ preventScroll: true })
  }

  /** Hover follows focus: the item under the pointer takes the focus (the browser shows no ring). */
  #onItemPointer(target: EventTarget | null): void {
    const item = target instanceof Element ? target.closest('.add-option') : null
    if (item instanceof HTMLElement && item !== document.activeElement) item.focus({ preventScroll: true })
  }

  /** Focus left the menu and its button (Tab, a click elsewhere, a script): the menu closes. */
  #onDocumentFocus(target: EventTarget | null): void {
    if (!(target instanceof Node) || this.#menu.contains(target) || this.#add.contains(target)) return
    if (this.#menuOpen) this.#menu.hidePopover()
  }

  /** Tab shows the bar: a hidden bar is out of the tab order, so it shows before the focus moves into it. */
  #onKey(event: KeyboardEvent): void {
    if (event.key === 'Tab') this.wake()
  }

  /**
   * The pointer left the host: the bar hides at once, unless focus or the menu holds it. A touch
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
    this.wake()
    this.#setFocusInBar(target instanceof Element && this.contains(target) && target.matches(':focus-visible'))
  }

  #setFocusInBar(inBar: boolean): void {
    this.#focusInBar = inBar
    this.#syncIdle()
  }

  /** The bar is hidden when nothing holds it: recent activity, focus inside it, an open menu. */
  #syncIdle(): void {
    this.toggleAttribute('controls-idle', !(this.#awake || this.#focusInBar || this.#menuOpen))
  }

  #addRequest(sourceId: string): void {
    this.dispatchEvent(new CustomEvent('addrequest', { bubbles: true, detail: { sourceId } }))
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-controls': MultiviewControls
  }

  /** The bubbling events of `<multiview-controls>`, with their payloads. */
  interface HTMLElementEventMap {
    addrequest: CustomEvent<{ sourceId: string }>
    resetrequest: Event
  }
}

if (!customElements.get('multiview-controls')) customElements.define('multiview-controls', MultiviewControls)
