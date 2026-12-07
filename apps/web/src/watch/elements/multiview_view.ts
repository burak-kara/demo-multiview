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

import { icon, MoveDiagonal2, X } from '../../shell/icons'

const VIEW_STATES = ['loading', 'playing', 'left', 'error'] as const

/** What a view shows: loading, playing, its publisher left, or an error. */
export type ViewState = (typeof VIEW_STATES)[number]

export function isViewState(value: string | null): value is ViewState {
  return VIEW_STATES.some((state) => state === value)
}

/**
 * `<multiview-view>`: one source's view inside the player frame, in light DOM and unstyled. Children,
 * by class: `canvas` (the video), `top` (a row that holds `label`, `badge` and `remove`),
 * `status` (text over the video) and `resize-handle`. `remove` is a button,
 * `aria-label="Remove <label>"`. Host attributes for the CSS: `state`, `selected`, `highlighted`.
 *
 * The remove button dispatches `viewremoverequest` on the view. It does not bubble: the player that
 * holds the view knows its source id and reports the request itself.
 *
 * The children exist from construction, so `canvas` can take a player's video before the view is
 * on the page; they are added on the first connection (a custom element constructor must not add
 * children). Moving the view does not re-create them.
 */
export class MultiviewView extends HTMLElement {
  readonly #canvas = document.createElement('canvas')
  readonly #top = document.createElement('div')
  readonly #label = document.createElement('span')
  readonly #badge = document.createElement('span')
  readonly #status = document.createElement('span')
  readonly #remove = document.createElement('button')
  readonly #handle = document.createElement('div')
  #built = false

  constructor() {
    super()
    this.#remove.addEventListener('click', () => this.dispatchEvent(new Event('viewremoverequest')))
  }

  connectedCallback(): void {
    if (this.#built) return
    this.#built = true
    this.#canvas.className = 'canvas'
    this.#label.className = 'label'
    this.#badge.className = 'badge'
    this.#status.className = 'status'
    this.#remove.className = 'remove'
    this.#remove.type = 'button'
    this.#remove.append(icon(X))
    this.#nameRemove(this.label)
    this.#handle.className = 'resize-handle'
    this.#handle.setAttribute('aria-hidden', 'true')
    this.#handle.append(icon(MoveDiagonal2))
    this.#top.className = 'top'
    this.#top.append(this.#label, this.#badge, this.#remove)
    this.append(this.#canvas, this.#top, this.#status, this.#handle)
  }

  /** The canvas the source's player draws to. */
  get canvas(): HTMLCanvasElement {
    return this.#canvas
  }

  /** The source's name; it also names the remove button and is the label's title. */
  get label(): string {
    return this.#label.textContent ?? ''
  }

  set label(label: string) {
    this.#label.textContent = label
    // The label can end with an ellipsis on a narrow view: the title keeps the full id
    this.#label.title = label
    this.#nameRemove(label)
  }

  /** Short rendition and priority text, such as `720p · 64`. */
  get badge(): string {
    return this.#badge.textContent ?? ''
  }

  set badge(badge: string) {
    this.#badge.textContent = badge
  }

  /** Text over the video, such as the error message; empty while it plays. */
  get message(): string {
    return this.#status.textContent ?? ''
  }

  set message(message: string) {
    this.#status.textContent = message
    // The status can end with an ellipsis on a small view: the title keeps the whole text
    this.#status.title = message
  }

  get state(): ViewState {
    const state = this.getAttribute('state')
    return isViewState(state) ? state : 'loading'
  }

  set state(state: ViewState) {
    this.setAttribute('state', state)
  }

  get selected(): boolean {
    return this.hasAttribute('selected')
  }

  set selected(selected: boolean) {
    this.toggleAttribute('selected', selected)
  }

  /** Marked because the same source is hovered or selected in another panel. */
  get highlighted(): boolean {
    return this.hasAttribute('highlighted')
  }

  set highlighted(highlighted: boolean) {
    this.toggleAttribute('highlighted', highlighted)
  }

  // An icon-only button: the name is also its tooltip
  #nameRemove(label: string): void {
    this.#remove.setAttribute('aria-label', `Remove ${label}`)
    this.#remove.title = `Remove ${label}`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'multiview-view': MultiviewView
  }

  /** The event of `<multiview-view>`: it does not bubble and has no payload. */
  interface HTMLElementEventMap {
    viewremoverequest: Event
  }
}

if (!customElements.get('multiview-view')) customElements.define('multiview-view', MultiviewView)
