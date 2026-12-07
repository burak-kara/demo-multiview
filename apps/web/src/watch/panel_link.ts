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

import type { MultiviewPlayer } from './elements/multiview_player'
import type { MultiviewTimeline } from './elements/multiview_timeline'
import type { MultiviewView } from './elements/multiview_view'
import type { MultiviewWireLog } from './elements/multiview_wire_log'

/**
 * Links the player, the data timeline and the wire log:
 *
 * - hovering or selecting a view highlights its source in the timeline and the wire log (hover
 *   wins while it lasts);
 * - hovering a lane or a log row highlights its view and the source in both panels, falling back
 *   to the selected view;
 * - pausing the wire log pauses its log and the timeline.
 *
 * `viewOf` gives the source id of a `<multiview-view>`. Every listener goes when `signal` aborts.
 */
export class PanelLink {
  readonly #player: MultiviewPlayer
  readonly #timeline: MultiviewTimeline
  readonly #wireLog: MultiviewWireLog
  #views: ReadonlyMap<string, MultiviewView> = new Map()
  #hovered: string | undefined

  constructor(
    player: MultiviewPlayer,
    timeline: MultiviewTimeline,
    wireLog: MultiviewWireLog,
    viewOf: (element: Element) => string | undefined,
    signal: AbortSignal,
  ) {
    this.#player = player
    this.#timeline = timeline
    this.#wireLog = wireLog
    player.addEventListener(
      'pointerover',
      (event) => {
        const element = event.target instanceof Element ? event.target.closest('multiview-view') : null
        this.#hover(element ? viewOf(element) : undefined)
      },
      { signal },
    )
    player.addEventListener('pointerleave', () => this.#hover(undefined), { signal })
    player.addEventListener(
      'viewselect',
      () => {
        wireLog.selected = player.selected
        this.#link()
      },
      { signal },
    )
    for (const panel of [timeline, wireLog]) {
      panel.addEventListener(
        'hoversource',
        (event) => {
          const { sourceId } = (event as CustomEvent<{ sourceId: string | undefined }>).detail
          this.#highlight(sourceId ?? player.selected)
          for (const [id, view] of this.#views) view.highlighted = id === sourceId
        },
        { signal },
      )
    }
    wireLog.addEventListener(
      'pausechange',
      (event) => {
        const { paused } = (event as CustomEvent<{ paused: boolean }>).detail
        if (wireLog.log) wireLog.log.paused = paused
        timeline.paused = paused
        wireLog.paused = paused
      },
      { signal },
    )
  }

  /** The shown views, by source id. A hovered view that is no longer shown is no longer hovered. */
  setViews(views: ReadonlyMap<string, MultiviewView>): void {
    this.#views = views
    if (this.#hovered !== undefined && !views.has(this.#hovered)) this.#hover(undefined)
  }

  #hover(sourceId: string | undefined): void {
    if (sourceId === this.#hovered) return
    this.#hovered = sourceId
    this.#link()
  }

  /** The timeline and the wire log mark the hovered view's source, else the selected one. */
  #link(): void {
    this.#highlight(this.#hovered ?? this.#player.selected)
  }

  #highlight(sourceId: string | undefined): void {
    this.#timeline.highlight(sourceId)
    this.#wireLog.highlight(sourceId)
  }
}
