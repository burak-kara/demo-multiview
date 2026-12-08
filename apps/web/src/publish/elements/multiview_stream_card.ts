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
import { acceptHintOnTab } from '../../shell/channels'
import { Camera, icon, Monitor, Play, Square, Terminal, X } from '../../shell/icons'
import { LADDERS, type SourceKind } from '../config'
import { drawFrame } from '../pattern'
import type { StreamStats } from '../service'
import type { StreamCard, StreamPatch } from '../streams'

/** A camera of this device, as `listCameras` gives it. */
export interface CameraInfo {
  deviceId: string
  label: string
}

/** The detail of `cardedit`. */
export interface CardEdit {
  id: number
  patch: StreamPatch
}

/** What a card shows, apart from the health that `stats` sets. */
export interface StreamCardProps {
  card: Readonly<StreamCard>
  preview?: MediaStream | undefined
  cameras: readonly CameraInfo[]
  /** The reason per source kind that this card cannot use it. */
  blocked: Partial<Record<SourceKind, string>>
  channelError?: string | undefined
  namespace: string
}

const KIND_ICONS: Record<SourceKind, IconNode> = { camera: Camera, screen: Monitor, test: Terminal }

/** The test-pattern preview: a small canvas, drawn at the pattern's own frame rate until the card stops. */
const PREVIEW_WIDTH = 320
const PREVIEW_HEIGHT = 180
const PATTERN_INTERVAL_MS = 1000 / LADDERS.test.framerate

const CAMERA_PREFIX = 'camera:'

/** A source kind with no device to choose: its option value is the kind itself. */
const isPatternKind = (value: string): value is Exclude<SourceKind, 'camera'> => value === 'screen' || value === 'test'

/** U+2002 EN SPACE: it joins a number to its unit and spaces the ladder's dots. */
const EN_SPACE = '\u2002'

/** The heights of a kind's renditions, joined by an en-spaced dot: `720 · 180`, `720 · 360 · 180`. */
const ladderText = (kind: SourceKind): string =>
  LADDERS[kind].renditions.map((r) => r.height).join(`${EN_SPACE}·${EN_SPACE}`)

/**
 * `<multiview-stream-card>`: one stream of the Publish page, in light DOM. It shows the preview (a muted
 * `<video>` of the capture for a camera or a screen share, the drawn pattern for a test pattern),
 * the source select, the channel input with its namespace and error, the ladder, the health while
 * live, the state and one action button: Go Live (a draft without an error), Stop (live), Cancel
 * (starting), none when stopped. A draft or stopped card has a remove button.
 *
 * The owner calls `update` with the card and what goes with it ({@link StreamCardProps}), and sets
 * `stats`, which changes only the health text. The card changes nothing itself: it
 * sends bubbling events with the card id, `cardedit {id, patch}`, `cardstart {id}`,
 * `cardstop {id}` and `cardremove {id}`, from within the click, so the owner keeps its user
 * activation.
 */
export class MultiviewStreamCard extends HTMLElement {
  readonly #previewBox = document.createElement('div')
  readonly #video = document.createElement('video')
  readonly #canvas = document.createElement('canvas')
  readonly #placeholder = document.createElement('div')
  readonly #remove = document.createElement('button')
  readonly #kindIcon = document.createElement('span')
  readonly #source = document.createElement('select')
  readonly #channel = document.createElement('input')
  readonly #namespaceLine = document.createElement('p')
  readonly #error = document.createElement('p')
  readonly #ladder = document.createElement('span')
  readonly #fps = document.createElement('span')
  readonly #health = document.createElement('p')
  readonly #state = document.createElement('span')
  readonly #action = document.createElement('button')
  #card: Readonly<StreamCard> | undefined
  #stats: StreamStats | undefined
  #preview: MediaStream | undefined
  #cameras: readonly CameraInfo[] = []
  #blocked: Partial<Record<SourceKind, string>> = {}
  #channelError: string | undefined
  #namespace = ''
  /** The options the select was last built from, so an open select is not rebuilt for nothing. */
  #options: readonly SourceOption[] = []
  #shownKind: SourceKind | undefined
  /** The video, the canvas or the placeholder, whichever the preview shows. */
  #shownPreview: HTMLElement | undefined
  #timer: ReturnType<typeof setInterval> | undefined
  #frame = 0
  #built = false

  constructor() {
    super()
    this.#video.muted = true
    this.#video.autoplay = true
    this.#video.playsInline = true
    this.#canvas.width = PREVIEW_WIDTH
    this.#canvas.height = PREVIEW_HEIGHT
    this.#source.addEventListener('change', () => {
      const patch = this.#patchOf(this.#source.value)
      if (patch !== undefined) this.#edit(patch)
    })
    this.#channel.addEventListener('input', () => this.#edit({ channel: this.#channel.value }))
    acceptHintOnTab(this.#channel)
    this.#action.addEventListener('click', () => {
      const state = this.#card?.state
      if (state === 'draft') this.#send('cardstart')
      else if (state === 'live' || state === 'starting') this.#send('cardstop')
    })
    this.#remove.addEventListener('click', () => this.#send('cardremove'))
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#built = true
      this.#build()
    }
    this.#render()
  }

  disconnectedCallback(): void {
    this.#stopPattern()
    this.#video.srcObject = null
  }

  /** Shows `props`, rendering once. */
  update(props: StreamCardProps): void {
    this.#card = props.card
    this.#preview = props.preview
    this.#cameras = props.cameras
    this.#blocked = props.blocked
    this.#channelError = props.channelError
    this.#namespace = props.namespace
    this.#render()
  }

  /** The health of a live stream; the rest of the card is left as it is. */
  set stats(stats: StreamStats | undefined) {
    this.#stats = stats
    if (this.#card !== undefined) this.#renderHealth(this.#card)
  }

  #build(): void {
    this.setAttribute('role', 'group')
    this.#previewBox.className = 'preview'
    this.#placeholder.className = 'placeholder-icon'
    this.#remove.type = 'button'
    this.#remove.className = 'remove'
    this.#remove.title = 'Remove stream'
    this.#remove.setAttribute('aria-label', 'Remove stream')
    this.#remove.append(icon(X))
    this.#previewBox.append(this.#remove)

    this.#kindIcon.className = 'kind-icon'
    this.#source.className = 'source input'
    const sourceRow = document.createElement('div')
    sourceRow.className = 'source-row'
    sourceRow.append(this.#kindIcon, this.#source)

    this.#channel.className = 'channel input mono'
    this.#channel.maxLength = 32
    this.#channel.spellcheck = false
    this.#channel.autocomplete = 'off'
    this.#namespaceLine.className = 'namespace mono'
    this.#error.className = 'error'

    this.#ladder.className = 'chip ladder'
    this.#ladder.title = 'Rendition heights'
    this.#fps.className = 'chip fps'
    const chips = document.createElement('div')
    chips.className = 'card-chips'
    chips.append(this.#ladder, this.#fps)
    this.#health.className = 'health mono'

    this.#action.type = 'button'
    this.#action.className = 'action'
    this.#state.className = 'state'
    const footer = document.createElement('div')
    footer.className = 'footer'
    footer.append(this.#action, this.#state)

    this.append(
      this.#previewBox,
      field('Source', sourceRow),
      field('Channel', this.#channel),
      this.#namespaceLine,
      this.#error,
      chips,
      this.#health,
      footer,
    )
  }

  #render(): void {
    const card = this.#card
    if (!this.#built || card === undefined) return
    const draft = card.state === 'draft'
    this.setAttribute('aria-label', `Stream ${card.channel || card.id}`)
    this.setAttribute('state', card.state)

    this.#renderPreview(card)
    this.#remove.hidden = card.state !== 'draft' && card.state !== 'stopped'

    if (this.#shownKind !== card.kind) {
      this.#shownKind = card.kind
      this.#kindIcon.replaceChildren(icon(KIND_ICONS[card.kind]))
    }
    this.#renderOptions(card)
    this.#source.disabled = !draft
    if (this.#channel.value !== card.channel) this.#channel.value = card.channel
    this.#channel.placeholder = card.hint
    this.#channel.disabled = !draft
    this.#namespaceLine.textContent = this.#namespace

    const error = draft ? (this.#channelError ?? this.#blocked[card.kind]) : undefined
    this.#error.textContent = error ?? ''
    this.#error.hidden = error === undefined

    this.#ladder.textContent = ladderText(card.kind)
    this.#fps.textContent = `${LADDERS.test.framerate}${EN_SPACE}fps`
    this.#fps.hidden = card.kind !== 'test'

    this.#renderHealth(card)

    this.#renderAction(card, error)
    this.#state.textContent = stateText(card)
    this.#state.hidden = this.#state.textContent === ''
  }

  #renderHealth(card: Readonly<StreamCard>): void {
    const stats = card.state === 'live' ? this.#stats : undefined
    this.#health.textContent =
      stats === undefined
        ? ''
        : `${stats.fps}${EN_SPACE}fps · ${stats.dropped}${EN_SPACE}dropped · queue${EN_SPACE}${stats.queue}`
    this.#health.hidden = stats === undefined
  }

  #renderAction(card: Readonly<StreamCard>, error: string | undefined): void {
    const live = card.state === 'live' || card.state === 'starting'
    const label = card.state === 'live' ? 'Stop' : card.state === 'starting' ? 'Cancel' : 'Go Live'
    this.#action.hidden = card.state === 'stopped'
    this.#action.disabled = card.state === 'draft' && error !== undefined
    this.#action.classList.toggle('stop', live)
    this.#action.classList.toggle('go', !live)
    if (this.#action.textContent !== label) this.#action.replaceChildren(icon(live ? Square : Play), label)
  }

  /** The video of a granted capture, the drawn pattern of a test pattern, else the kind's icon. */
  #renderPreview(card: Readonly<StreamCard>): void {
    const shown = card.kind === 'test' ? this.#canvas : this.#preview !== undefined ? this.#video : this.#placeholder
    if (shown !== this.#video) this.#video.srcObject = null
    else if (this.#video.srcObject !== this.#preview) this.#video.srcObject = this.#preview ?? null
    if (shown === this.#placeholder) this.#placeholder.replaceChildren(icon(KIND_ICONS[card.kind]))
    if (this.#shownPreview !== shown) {
      this.#shownPreview?.remove()
      this.#shownPreview = shown
      this.#previewBox.prepend(shown)
    }
    // A stopped card keeps its last frame: nothing is sent any more
    if (shown === this.#canvas && this.isConnected && card.state !== 'stopped') this.#startPattern()
    else this.#stopPattern()
  }

  /** Rebuilds the options only when the cameras or the blocks changed, then selects the card's source. */
  #renderOptions(card: Readonly<StreamCard>): void {
    const value =
      card.kind === 'camera' ? CAMERA_PREFIX + (card.deviceId ?? this.#cameras[0]?.deviceId ?? '') : card.kind
    const options: SourceOption[] = [
      { value: 'test', text: 'Test pattern', blocked: this.#blocked.test },
      { value: 'screen', text: 'Screen share', blocked: this.#blocked.screen },
      ...this.#cameras.map((camera, i) => ({
        value: CAMERA_PREFIX + camera.deviceId,
        text: `Camera — ${camera.label || `Camera ${i + 1}`}`,
        blocked: this.#blocked.camera,
      })),
    ]
    // A camera that is no longer listed stays shown
    if (!options.some((option) => option.value === value))
      options.push({ value, text: 'Camera', blocked: this.#blocked.camera })
    if (!sameOptions(options, this.#options)) {
      this.#options = options
      this.#source.replaceChildren(
        ...options.map(({ value: v, text, blocked }) => {
          const option = document.createElement('option')
          option.value = v
          option.textContent = text
          option.disabled = blocked !== undefined
          if (blocked !== undefined) option.title = blocked
          return option
        }),
      )
    }
    this.#source.value = value
  }

  #patchOf(value: string): StreamPatch | undefined {
    if (!value.startsWith(CAMERA_PREFIX)) return isPatternKind(value) ? { kind: value } : undefined
    const deviceId = value.slice(CAMERA_PREFIX.length)
    // Before the first camera permission the browser lists a camera with no id: the browser picks it
    return deviceId === '' ? { kind: 'camera' } : { kind: 'camera', deviceId }
  }

  #startPattern(): void {
    if (this.#timer !== undefined) return
    const context = this.#canvas.getContext('2d')
    // No 2D context (a test DOM): the preview stays empty
    if (context === null) return
    const draw = () => {
      const card = this.#card
      if (card !== undefined) drawFrame(context, { id: card.id, name: card.channel || '…' }, this.#frame++, Date.now())
    }
    draw()
    this.#timer = setInterval(draw, PATTERN_INTERVAL_MS)
  }

  #stopPattern(): void {
    clearInterval(this.#timer)
    this.#timer = undefined
  }

  #edit(patch: StreamPatch): void {
    const id = this.#card?.id
    if (id === undefined) return
    this.dispatchEvent(new CustomEvent<CardEdit>('cardedit', { bubbles: true, detail: { id, patch } }))
  }

  #send(type: 'cardstart' | 'cardstop' | 'cardremove'): void {
    const id = this.#card?.id
    if (id === undefined) return
    this.dispatchEvent(new CustomEvent<{ id: number }>(type, { bubbles: true, detail: { id } }))
  }
}

/** An option of the source select; `blocked` is the reason it cannot be chosen. */
interface SourceOption {
  value: string
  text: string
  blocked: string | undefined
}

function sameOptions(a: readonly SourceOption[], b: readonly SourceOption[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]
      return y !== undefined && x.value === y.value && x.text === y.text && x.blocked === y.blocked
    })
  )
}

/** A labelled field: the uppercase label over its control. */
function field(label: string, control: HTMLElement): HTMLLabelElement {
  const element = document.createElement('label')
  element.className = 'field'
  const text = document.createElement('span')
  text.className = 'label'
  text.textContent = label
  element.append(text, control)
  return element
}

/** The state line: `LIVE`, `starting`, `stopped · <reason>`, or a draft's last failure. */
function stateText(card: Readonly<StreamCard>): string {
  switch (card.state) {
    case 'draft':
      return card.message ?? ''
    case 'starting':
      return 'starting'
    case 'live':
      return 'LIVE'
    case 'stopped':
      return card.message === undefined ? 'stopped' : `stopped · ${card.message}`
  }
}

if (!customElements.get('multiview-stream-card')) customElements.define('multiview-stream-card', MultiviewStreamCard)

declare global {
  interface HTMLElementTagNameMap {
    'multiview-stream-card': MultiviewStreamCard
  }

  /** The bubbling events of `<multiview-stream-card>`, with their payloads. */
  interface HTMLElementEventMap {
    cardedit: CustomEvent<CardEdit>
    cardstart: CustomEvent<{ id: number }>
    cardstop: CustomEvent<{ id: number }>
    cardremove: CustomEvent<{ id: number }>
  }
}
