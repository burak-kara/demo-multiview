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

import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ConnectionClient } from './connection'
import type { FromWorker, ToWorker } from './protocol'
import { Publisher, START_DEADLINE_MS } from './publisher'

/**
 * A stand-in client whose relay never answers: `init()` waits until the test calls `connect()`,
 * and PUBLISH_NAMESPACE gets no reply. Like `MOQtailClient`, `disconnect()` emits
 * `sessionterminated` once.
 */
class SilentClient {
  readonly #listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  readonly disconnect = vi.fn(async () => {
    if (this.#ended) return
    this.#ended = true
    this.emit('sessionterminated', 'disconnect')
  })
  readonly publishNamespace = vi.fn(() => new Promise<never>(() => undefined))
  #ended = false
  connect!: () => void

  init(): Promise<void> {
    return new Promise((resolve) => (this.connect = resolve))
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener])
  }

  emit(event: string, ...args: unknown[]): void {
    this.#listeners.get(event)?.forEach((listener) => listener(...args))
  }
}

const START: Extract<ToWorker, { type: 'start' }> = {
  type: 'start',
  id: 1,
  relayUrl: 'moqt://127.0.0.1:4433',
  namespace: 'multiview/3f9a1c02/news',
  label: 'news',
  index: 1,
  kind: 'test',
}

const TIMEOUT: FromWorker = {
  type: 'failed',
  id: 1,
  message: 'The relay did not answer within 10 s.',
  announced: false,
}

function rig() {
  const made: SilentClient[] = []
  const posted: FromWorker[] = []
  const publisher = new Publisher(
    () => {
      const client = new SilentClient()
      made.push(client)
      return client as unknown as ConnectionClient
    },
    (message) => posted.push(message),
  )
  return { publisher, made, posted }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('a start that gets no setup in 10 s fails and closes the connection', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS - 1)
  expect(posted).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(posted).toEqual([TIMEOUT])
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
})

test('a start whose announce gets no answer in 10 s fails with announced true: PUBLISH_NAMESPACE was sent', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  made[0]?.connect()
  await vi.advanceTimersByTimeAsync(0)
  expect(made[0]?.publishNamespace).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([{ ...TIMEOUT, announced: true }])
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
})

test('a late setup after the deadline is ignored', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  made[0]?.connect()
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([TIMEOUT])
  expect(made[0]?.publishNamespace).not.toHaveBeenCalled()
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  // A new start of the same id is a fresh attempt on a new connection, with its own deadline
  publisher.handle(START)
  expect(made[1]).toBeInstanceOf(SilentClient)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([TIMEOUT, TIMEOUT])
})
