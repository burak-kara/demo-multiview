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

import { Tuple } from 'moqtail/model'
import { formatMsfUrl, liveBuffer, MOQtailPlayer, type MediaSourceElement } from 'moqtail/player'
import { logger } from 'moqtail/util'
import { PRIORITY, RENDITION, type Role } from './role'
import { SubscriberPriority } from './subscriber_priority'

const LOG = 'viewer/view'

export type ViewState = 'waiting' | 'playing' | 'error'
type StateListener = (state: ViewState, detail?: string) => void

/** The namespace of camera `index`, as the publisher names it. */
function cameraNamespace(index: number): Tuple {
  return Tuple.fromUtf8Path(`multiview/cam-${index}`)
}

/** The catalog URL of camera `index`: its namespace, track `catalog`. */
export function catalogUrl(relayUrl: string, index: number): string {
  return formatMsfUrl(relayUrl, cameraNamespace(index), 'catalog')
}

/**
 * One camera: a MOQtailPlayer drawing to a canvas. Every view's player shares the page's one
 * MOQT session. The role picks the rendition (pinned) and the SUBSCRIBER_PRIORITY of the
 * view's media subscriptions.
 */
export class View {
  readonly index: number
  readonly element: HTMLButtonElement
  readonly #relayUrl: string
  readonly #canvas: HTMLCanvasElement
  readonly #badge: HTMLElement
  readonly #listeners: StateListener[] = []
  readonly #priority: SubscriberPriority
  #player: MOQtailPlayer | undefined
  #role: Role = 'tile'
  #state: ViewState = 'waiting'
  #lastPriority: number | undefined

  constructor(index: number, relayUrl: string, container: HTMLElement) {
    this.index = index
    this.#relayUrl = relayUrl
    this.#priority = new SubscriberPriority(
      cameraNamespace(index),
      Object.values(RENDITION),
      PRIORITY[this.#role],
      (_requestId, priority) => (this.#lastPriority = priority),
    )
    // A button, so a view is selectable by click and keyboard (MultiviewController picks the main view)
    this.element = document.createElement('button')
    this.element.type = 'button'
    this.element.className = 'view'
    this.element.setAttribute('aria-label', this.label)
    this.element.setAttribute('aria-pressed', 'false')
    this.element.dataset['index'] = String(index)
    this.#canvas = document.createElement('canvas')
    this.#badge = document.createElement('span')
    this.#badge.className = 'badge'
    this.element.append(this.#canvas, this.#badge)
    container.append(this.element)
    this.#setState('waiting')
  }

  get label(): string {
    return `Camera ${this.index}`
  }

  get role(): Role {
    return this.#role
  }

  get state(): ViewState {
    return this.#state
  }

  get player(): MOQtailPlayer {
    if (!this.#player) throw new Error(`view ${this.index} is not started`)
    return this.#player
  }

  /** The rendition playing now, if the player has one. */
  get rendition(): string | undefined {
    return this.#source()
      ?.getRenditions()
      .find((r) => r.active)?.id
  }

  /** The SUBSCRIBER_PRIORITY of this view's latest REQUEST_UPDATE. */
  get lastPriority(): number | undefined {
    return this.#lastPriority
  }

  on(event: 'state', listener: StateListener): void {
    if (event === 'state') this.#listeners.push(listener)
  }

  /** Starts the player on this camera's catalog, as a tile until `setRole` says otherwise. */
  async start(): Promise<void> {
    const player = new MOQtailPlayer({ plugins: [liveBuffer({ targetLatency: 0.5 })] })
    this.#player = player
    // Emitted before the player subscribes, and again after each reconnect
    player.on('client', (client) => this.#priority.attach(client))
    player.on('playing', () => this.#setState('playing'))
    player.on('error', (error) => {
      logger.warn(LOG, `view ${this.index}`, error)
      this.#setState('error', error.message)
    })
    player.source(catalogUrl(this.#relayUrl, this.index), { switchFrom: true }).sink(this.#canvas)
    try {
      await player.start()
      await this.#source()?.selectRenditions([RENDITION[this.#role]])
    } catch (error) {
      this.#setState('error', error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  /**
   * Sets the role: its priority, sent with REQUEST_UPDATE, then its rendition, pinned, which
   * switches with SWITCH_FROM. No-op when the role is unchanged.
   */
  async setRole(role: Role): Promise<void> {
    if (role === this.#role) return
    this.#role = role
    this.#priority.setPriority(PRIORITY[role])
    const source = this.#source()
    if (!source) return
    await source.selectRenditions([RENDITION[role]])
  }

  async destroy(): Promise<void> {
    this.#priority.detach()
    await this.#player?.destroy()
    this.element.remove()
  }

  #source(): MediaSourceElement | undefined {
    return this.#player?.mediaSources[0]
  }

  #setState(state: ViewState, detail?: string): void {
    this.#state = state
    this.element.dataset['state'] = state
    this.#badge.textContent = detail ? `${state}: ${detail}` : state
    for (const listener of this.#listeners) listener(state, detail)
  }
}
