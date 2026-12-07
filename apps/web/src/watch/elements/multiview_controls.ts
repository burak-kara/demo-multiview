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

/**
 * `<multiview-controls>`: the player's control bar, in light DOM and unstyled; it carries the
 * `controls` class. Children, by class: `live`, `delay`, `badges`, `reset`, `add`, `add-menu` and
 * `fullscreen`. Events (bubbling `CustomEvent`s): `addrequest {sourceId}` (a source chosen in the
 * "+ view" menu) and `resetrequest`. The badges button toggles `badges-hidden` on the enclosing
 * `<multiview-player>` (the host); the fullscreen button toggles fullscreen of `fullscreenTarget`.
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

  readonly #delay = element('span', 'delay')
  readonly #badges = iconButton('badges', 'Badges', Tag)
  readonly #fullscreen = iconButton('fullscreen', 'Fullscreen', FullscreenEnter)
  readonly #add = iconButton('add', 'Add view', Plus)
  readonly #menu = element('div', 'add-menu')

  /** The player the bar belongs to: its pointer, focus and keys are the bar's activity. */
  get #host(): HTMLElement {
    return this.closest('multiview-player') ?? this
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
    // In the capture phase: an Escape that closes the menu is the bar's, before the host sees it
    host.addEventListener('keydown', (event) => this.#onKey(event), { capture: true, signal })
    document.addEventListener('fullscreenchange', this.#onFullscreenChange, { signal })
    this.#onFullscreenChange()
    // The bar starts shown, so the user sees it
    this.wake()
  }

  disconnectedCallback(): void {
    // The listeners are on the host and the document: do not leave them behind
    this.#connection?.abort()
    this.#connection = undefined
    this.#closeMenu()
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
    if (full) this.#closeMenu()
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
    reset.addEventListener('click', () => this.#dispatch('resetrequest'))

    this.#add.setAttribute('aria-haspopup', 'true')
    this.#add.setAttribute('aria-expanded', 'false')
    this.#add.addEventListener('click', () => (this.#menu.hidden ? this.#openMenu() : this.#closeMenu()))
    this.#menu.hidden = true
    this.#renderMenu()

    this.#fullscreen.addEventListener('click', () => {
      const target = this.fullscreenTarget
      if (document.fullscreenElement === target) {
        document.exitFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen exit was refused', error))
      } else {
        target.requestFullscreen().catch((error: unknown) => logger.warn(LOG, 'fullscreen was refused', error))
      }
    })

    this.append(live, this.#delay, this.#badges, reset, this.#add, this.#menu, this.#fullscreen)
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

  /**
   * Tab shows the bar: a hidden bar is out of the tab order, so it shows before the focus moves
   * into it. Escape closes the open menu, whichever control has the focus; the bar takes the key
   * (`preventDefault`), so the player does not also clear its selection.
   */
  #onKey(event: KeyboardEvent): void {
    if (event.key === 'Tab') this.wake()
    if (event.key === 'Escape' && !this.#menu.hidden) {
      event.preventDefault()
      this.wake()
      this.#closeMenu()
      this.#add.focus()
    }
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
    this.toggleAttribute('controls-idle', !(this.#awake || this.#focusInBar || !this.#menu.hidden))
  }

  #dispatch(type: string, detail?: object): void {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }))
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-controls': MultiviewControls
  }
}

if (!customElements.get('multiview-controls')) customElements.define('multiview-controls', MultiviewControls)
