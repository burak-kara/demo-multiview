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

const MS_PER_S = 1000

/**
 * A number and a unit, `s` or `ms`: accepts "0.18s" and "180ms", rejects "180" and "1m".
 * Tester: https://regex101.com/?regex=%5E(%5Cd%2B(%3F%3A%5C.%5Cd%2B)%3F%7C%5C.%5Cd%2B)(s%7Cms)%24&testString=0.18s%0A180ms%0A180%0A1m
 */
const TIME = /^(\d+(?:\.\d+)?|\.\d+)(s|ms)$/

/** A CSS `<time>` in seconds (`0.18s`) or milliseconds (`180ms`), as milliseconds. Throws on any other value. */
export function cssTime(value: string): number {
  const match = TIME.exec(value.trim())
  if (!match) throw new Error(`Not a CSS time in s or ms: "${value}"`)
  const amount = Number(match[1])
  return match[2] === 's' ? amount * MS_PER_S : amount
}
