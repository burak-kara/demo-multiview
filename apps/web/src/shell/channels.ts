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

/** A valid channel name: it becomes the last element of the namespace, so it holds no `/`. */
export const CHANNEL_PATTERN = /^[a-z0-9-]{1,32}$/

/** Example channel names that a channel field shows as its placeholder; each is a valid channel name. */
export const CHANNEL_HINTS: readonly [string, ...string[]] = [
  'news',
  'sports',
  'weather',
  'studio',
  'stage',
  'lobby',
  'arena',
  'garden',
  'harbor',
  'traffic',
  'concert',
  'backstage',
  'skyline',
  'street',
]

/**
 * A hint picked at random from those not in `taken`, or from all hints when every one is taken.
 * `random` returns a number in [0, 1) (tests pass a fixed one).
 */
export function pickChannelHint(taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const free = CHANNEL_HINTS.filter((hint) => !taken.has(hint))
  const pool = free.length > 0 ? free : CHANNEL_HINTS
  return pool[Math.floor(random() * pool.length)] ?? CHANNEL_HINTS[0]
}

/**
 * Makes Tab in the empty `input` take its placeholder as the value, as shell ghost text does. The
 * focus stays in the field, so the name can be edited; a second Tab moves on. An `input` event
 * tells the page's own listener. Shift+Tab, Tab with a modifier and Tab during IME composition are
 * left alone.
 */
export function acceptHintOnTab(input: HTMLInputElement): void {
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    if (event.isComposing || input.value !== '' || input.placeholder === '') return
    event.preventDefault()
    input.value = input.placeholder
    input.setSelectionRange(input.value.length, input.value.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
