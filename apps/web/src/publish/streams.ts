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

import { Emitter } from 'moqtail/util'
import { CHANNEL_PATTERN, pickChannelHint } from '../shell/channels'
import { MAX_STREAMS, type SourceKind } from './config'

export type StreamState = 'draft' | 'starting' | 'live' | 'stopped'

/** One stream on the Publish page. Only `StreamTable` changes it. */
export interface StreamCard {
  readonly id: number
  kind: SourceKind
  deviceId: string | undefined
  channel: string
  /**
   * The example name the channel field shows. Picked when the card is added; a draft gets a new one
   * when its hint becomes taken (see `StreamTable`). A card in another state keeps its hint.
   */
  hint: string
  state: StreamState
  message: string | undefined
}

/** The edits a draft card accepts. */
export interface StreamPatch {
  kind?: SourceKind
  deviceId?: string
  channel?: string
}

const KIND_LIMITS: Partial<Record<SourceKind, string>> = {
  camera: 'Only one camera stream per page.',
  screen: 'Only one screen share per page.',
}

/**
 * The streams of one page, their limits and the channel names used in this session. A name is
 * burnt once it was announced: the relay can still hold the old namespace, so the page never
 * announces it again. A hint is taken when it is burnt, another card's hint or another card's
 * non-empty channel. A new card gets a hint that is not taken, and after each change a draft whose
 * hint became taken gets a new one, before `change` fires. When every hint is taken, a new card's
 * hint may repeat and a draft keeps its hint. The table has no DOM and no network; the publish
 * service drives it.
 */
export class StreamTable extends Emitter<{ change: () => void }> {
  readonly #cards: StreamCard[] = []
  readonly #burnt = new Set<string>()
  readonly #random: () => number
  #nextId = 1

  /** `random` returns a number in [0, 1) and picks the hints (tests pass a fixed one). */
  constructor(random: () => number = Math.random) {
    super()
    this.#random = random
  }

  get cards(): readonly Readonly<StreamCard>[] {
    return this.#cards
  }

  get burnt(): ReadonlySet<string> {
    return this.#burnt
  }

  /**
   * Adds a test-pattern draft with no channel name. Its hint is not taken while a free hint is left;
   * else it may repeat. `undefined` at `MAX_STREAMS`.
   */
  add(): StreamCard | undefined {
    if (this.#cards.length >= MAX_STREAMS) return undefined
    const card: StreamCard = {
      id: this.#nextId++,
      kind: 'test',
      deviceId: undefined,
      channel: '',
      hint: pickChannelHint(this.#takenNames(undefined), this.#random),
      state: 'draft',
      message: undefined,
    }
    this.#cards.push(card)
    this.emit('change')
    return card
  }

  /** Removes a draft or stopped card. */
  remove(id: number): boolean {
    const index = this.#cards.findIndex((c) => c.id === id)
    const card = this.#cards[index]
    if (card === undefined || (card.state !== 'draft' && card.state !== 'stopped')) return false
    this.#cards.splice(index, 1)
    this.emit('change')
    return true
  }

  /** Edits a draft card; other cards are left as they are. */
  edit(id: number, patch: StreamPatch): void {
    const card = this.#find(id)
    if (card?.state !== 'draft') return
    if (patch.kind !== undefined) card.kind = patch.kind
    if (patch.deviceId !== undefined) card.deviceId = patch.deviceId
    if (patch.channel !== undefined) card.channel = patch.channel
    this.#refreshDraftHints()
    this.emit('change')
  }

  /** The first failing channel rule of a card, or `undefined`. */
  channelError(id: number): string | undefined {
    const card = this.#find(id)
    if (card === undefined) return undefined
    if (card.channel === '') return 'Enter a channel name.'
    if (!CHANNEL_PATTERN.test(card.channel)) return 'Use 1 to 32 characters from a-z, 0-9 and -.'
    if (this.#burnt.has(card.channel)) return 'This name was used in this session.'
    if (this.#cards.some((c) => c.id !== id && c.state !== 'stopped' && c.channel === card.channel))
      return 'Another stream uses this name.'
    return undefined
  }

  /** Why `id` cannot use `kind`: one camera and one screen share can run at a time. */
  kindBlocked(id: number, kind: SourceKind): string | undefined {
    const taken = this.#cards.some(
      (c) => c.id !== id && c.kind === kind && (c.state === 'starting' || c.state === 'live'),
    )
    return taken ? KIND_LIMITS[kind] : undefined
  }

  /** Moves a valid draft to `starting`. The caller starts the stream only when this is true. */
  beginStart(id: number): boolean {
    const card = this.#find(id)
    if (card?.state !== 'draft') return false
    if (this.channelError(id) !== undefined || this.kindBlocked(id, card.kind) !== undefined) return false
    card.state = 'starting'
    card.message = undefined
    this.emit('change')
    return true
  }

  /** Returns a starting card to draft, with no message: the visitor cancelled before the stream began. */
  cancelStart(id: number): void {
    const card = this.#find(id)
    if (card?.state !== 'starting') return
    card.state = 'draft'
    card.message = undefined
    this.emit('change')
  }

  markLive(id: number): void {
    const card = this.#find(id)
    if (card?.state !== 'starting') return
    card.state = 'live'
    this.emit('change')
  }

  /** Stops a starting or live card and burns its name. */
  markStopped(id: number, message?: string): void {
    const card = this.#find(id)
    if (card === undefined || (card.state !== 'starting' && card.state !== 'live')) return
    this.#stop(card, message)
    this.#refreshDraftHints()
    this.emit('change')
  }

  /**
   * A stream failed. From `live` the name was announced, so the card stops and the name is burnt.
   * From `starting`, an announced name is burnt and the card stops; before the announce the card
   * returns to draft with the reason and keeps its name.
   */
  markFailed(id: number, message: string, announced: boolean): void {
    const card = this.#find(id)
    if (card?.state !== 'starting' && card?.state !== 'live') return
    if (announced || card.state === 'live') this.#stop(card, message)
    else {
      card.state = 'draft'
      card.message = message
    }
    this.#refreshDraftHints()
    this.emit('change')
  }

  /**
   * The relay session ended, or the publish worker failed: every starting and live card stops
   * with `message`, and its name is burnt.
   */
  connectionLost(message = 'connection lost'): void {
    let changed = false
    for (const card of this.#cards) {
      if (card.state !== 'starting' && card.state !== 'live') continue
      this.#stop(card, message)
      changed = true
    }
    if (!changed) return
    this.#refreshDraftHints()
    this.emit('change')
  }

  /**
   * The names a hint must avoid: burnt names, and the hints and non-empty channels of the cards
   * other than `except`.
   */
  #takenNames(except: StreamCard | undefined): Set<string> {
    const others = this.#cards.filter((other) => other !== except)
    return new Set([
      ...this.#burnt,
      ...others.flatMap((other) => (other.channel === '' ? [other.hint] : [other.hint, other.channel])),
    ])
  }

  /**
   * Gives each draft whose hint is taken a hint that is not. A draft keeps its hint when every hint
   * is taken. Call it after a change of channels, burnt names or states, before `change` fires.
   */
  #refreshDraftHints(): void {
    this.#cards
      .filter((card) => card.state === 'draft')
      .forEach((draft) => {
        const taken = this.#takenNames(draft)
        if (!taken.has(draft.hint)) return
        const hint = pickChannelHint(taken, this.#random)
        if (!taken.has(hint)) draft.hint = hint
      })
  }

  #stop(card: StreamCard, message: string | undefined): void {
    card.state = 'stopped'
    card.message = message
    this.#burnt.add(card.channel)
  }

  #find(id: number): StreamCard | undefined {
    return this.#cards.find((c) => c.id === id)
  }
}
