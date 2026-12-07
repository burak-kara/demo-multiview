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

import { expect, test, vi } from 'vitest'
import { PublishConnection, type ConnectionClient } from './connection'

/**
 * A stand-in client. Like `MOQtailClient`, `disconnect()` emits `sessionterminated`, and only
 * once. `init()` waits until the test calls `connect()` or `refuse()`.
 */
class FakeClient {
  readonly #listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  readonly disconnect = vi.fn(() => {
    if (!this.#ended) {
      this.#ended = true
      this.emit('sessionterminated', 'disconnect')
    }
    return Promise.resolve()
  })
  #ended = false
  connect!: () => void
  refuse!: (e: Error) => void

  init(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.connect = resolve
      this.refuse = reject
    })
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener])
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.#listeners.get(event) ?? []) listener(...args)
  }
}

function setup() {
  const made: FakeClient[] = []
  const onLost = vi.fn()
  const create = vi.fn<(url: string) => ConnectionClient>(() => {
    const client = new FakeClient()
    made.push(client)
    return client as unknown as ConnectionClient
  })
  const connection = new PublishConnection(create, onLost)
  return { connection, made, onLost, create }
}

const URL = 'moqt://127.0.0.1:4433'

test('two starts during connect make one client', async () => {
  const { connection, made } = setup()
  const a = connection.client(URL, 1)
  const b = connection.client(URL, 1)
  made[0]?.connect()
  expect(await a).toBe(await b)
  expect(made).toHaveLength(1)
})

test('goaway disconnects and reports once', async () => {
  const { connection, made, onLost } = setup()
  const pending = connection.client(URL, 1)
  made[0]?.connect()
  await pending
  made[0]?.emit('goaway', {})
  made[0]?.emit('sessionterminated', 'closed')
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  expect(onLost).toHaveBeenCalledTimes(1)
})

test('start after loss makes a new client', async () => {
  const { connection, made } = setup()
  const first = connection.client(URL, 1)
  made[0]?.connect()
  await first
  made[0]?.emit('sessionterminated', 'relay closed')
  const second = connection.client(URL, 1)
  made[1]?.connect()
  expect(await second).toBe(made[1])
  expect(made).toHaveLength(2)
})

test('a failed connect is not a loss, and the next start connects anew', async () => {
  const { connection, made, onLost } = setup()
  const first = connection.client(URL, 1)
  made[0]?.refuse(new Error('handshake failed'))
  await expect(first).rejects.toThrow('handshake failed')
  const second = connection.client(URL, 1)
  made[1]?.connect()
  expect(await second).toBe(made[1])
  expect(onLost).not.toHaveBeenCalled()
})

test('close disconnects without a loss', async () => {
  const { connection, made, onLost } = setup()
  const pending = connection.client(URL, 1)
  made[0]?.connect()
  await pending
  await connection.close()
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  expect(onLost).not.toHaveBeenCalled()
})

test('closes when the last stream releases it', async () => {
  const { connection, made, onLost } = setup()
  const a = connection.client(URL, 1)
  const b = connection.client(URL, 2)
  made[0]?.connect()
  await Promise.all([a, b])
  connection.release(1)
  expect(made[0]?.disconnect).not.toHaveBeenCalled()
  connection.release(1)
  expect(made[0]?.disconnect).not.toHaveBeenCalled()
  connection.release(2)
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  expect(onLost).not.toHaveBeenCalled()
})

test('a client after that close is a new client for the new URL', async () => {
  const { connection, made, onLost, create } = setup()
  const first = connection.client(URL, 1)
  made[0]?.connect()
  await first
  connection.release(1)
  // A start that comes while the close runs gets a new client
  const second = connection.client('moqt://other:4433', 2)
  made[1]?.connect()
  expect(await second).toBe(made[1])
  expect(create).toHaveBeenLastCalledWith('moqt://other:4433')
  expect(onLost).not.toHaveBeenCalled()
})

test('a client to another relay is refused while the connection is held', async () => {
  const { connection, made } = setup()
  const first = connection.client(URL, 1)
  made[0]?.connect()
  await first
  await expect(connection.client('moqt://other:4433', 2)).rejects.toThrow(`the relay ${URL} is still in use`)
  expect(made).toHaveLength(1)
  connection.release(1)
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
})

test('the last release during connect fails the attempt at once and disconnects it once', async () => {
  const { connection, made, onLost } = setup()
  const pending = connection.client(URL, 1)
  connection.release(1)
  await expect(pending).rejects.toThrow('the publish connection was closed')
  // A setup that comes after the close changes nothing
  made[0]?.connect()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  expect(onLost).not.toHaveBeenCalled()
})
