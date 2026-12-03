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

import type { Role } from './role'

/** What the controller uses of a `View`. */
export interface ViewLike {
  readonly index: number
  readonly role: Role
  setRole(role: Role): Promise<void>
}

/**
 * Picks the main view. The layout changes at once; role changes run one swap at a time, and each
 * swap applies the latest requested main, so a burst of clicks ends with only the last one.
 */
export class MultiviewController {
  readonly #views: readonly ViewLike[]
  readonly #onLayout: (mainIndex: number) => void
  #mainIndex: number
  #swaps: Promise<void> = Promise.resolve()

  constructor(views: readonly ViewLike[], onLayout: (mainIndex: number) => void) {
    this.#views = views
    this.#onLayout = onLayout
    this.#mainIndex = views.findIndex((v) => v.role === 'main')
  }

  /** The requested main view's position in `views`; -1 before the first `setMain`. */
  get mainIndex(): number {
    return this.#mainIndex
  }

  /**
   * Shows view `index` as the main view, then promotes it and demotes the others. Rejects when
   * a view fails to change role; the next call retries every view that is not in place.
   */
  setMain(index: number): Promise<void> {
    const view = this.#views[index]
    if (!view) return Promise.reject(new RangeError(`no view at ${index}`))
    // A main view whose promotion failed is not in place, so it can be asked again
    if (index === this.#mainIndex && view.role === 'main') return Promise.resolve()

    if (index !== this.#mainIndex) {
      this.#mainIndex = index
      this.#onLayout(index)
    }

    const swap = this.#swaps.then(() => this.#swap())
    // The chain goes on after a failed swap; the caller gets the failure
    this.#swaps = swap.catch(() => undefined)
    return swap
  }

  async #swap(): Promise<void> {
    const main = this.#views[this.#mainIndex]!
    // Promote first: the new main starts its switch before the old one gives up its rendition
    await main.setRole('main')

    const demotions = this.#views.filter((v) => v !== main && v.role === 'main').map((v) => v.setRole('tile'))
    const failed = (await Promise.allSettled(demotions)).filter((r) => r.status === 'rejected')
    if (failed.length > 0)
      throw new AggregateError(
        failed.map((r) => r.reason),
        'a view failed to leave the main role',
      )
  }
}
