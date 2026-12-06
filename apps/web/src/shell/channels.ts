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

/** Example channel names that a channel field shows as its placeholder; each is a valid channel name. */
export const CHANNEL_HINTS: readonly string[] = [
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
  return pool[Math.floor(random() * pool.length)]!
}
