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

import { logger } from 'moqtail/util'
import { expect, test, vi } from 'vitest'
import type { DiscoveryClient } from './discovery'
import { DiscoverySession } from './discovery_session'
import { FakeClient } from './testing'

/** Lets pending promises settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** A session whose connect the test answers: `setUp` hands over a new client, `refuse` fails it. */
function rig() {
  const waiting: { resolve: (client: FakeClient) => void; reject: (error: Error) => void }[] = []
  const connect = vi.fn(() => new Promise<DiscoveryClient>((resolve, reject) => waiting.push({ resolve, reject })))
  const onClient = vi.fn()
  const onChange = vi.fn()
  const session = new DiscoverySession(connect, onClient, onChange)
  const setUp = async (): Promise<FakeClient> => {
    const client = new FakeClient()
    waiting.shift()?.resolve(client)
    await settle()
    return client
  }
  const refuse = async (): Promise<void> => {
    waiting.shift()?.reject(new Error('refused'))
    await settle()
  }
  return { session, connect, onClient, onChange, setUp, refuse }
}

test('open twice opens one session', async () => {
  const { session, connect, onClient, setUp } = rig()
  session.open()
  session.open()
  expect(connect).toHaveBeenCalledTimes(1)
  expect(session.client).toBeUndefined()

  const client = await setUp()
  session.open()
  expect(connect).toHaveBeenCalledTimes(1)
  expect(session.client).toBe(client)
  expect(onClient.mock.calls).toEqual([[client]])
  expect(client.listenerCount('sessionterminated')).toBe(1)
})

test('a session set up after close is closed at once', async () => {
  const { session, onClient, onChange, setUp } = rig()
  session.open()
  await session.close()
  const late = await setUp()
  expect(late.disconnectCount).toBe(1)
  expect(late.listenerCount('sessionterminated')).toBe(0)
  expect(session.client).toBeUndefined()
  expect(onClient).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()
})

test('a session that ends calls onChange and drops its listener', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const { session, connect, onChange, setUp } = rig()
  session.open()
  const client = await setUp()
  client.terminate()
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(session.client).toBeUndefined()
  expect(client.listenerCount('sessionterminated')).toBe(0)
  // An ended session is dropped, not closed, and the next open opens a new one
  expect(client.disconnectCount).toBe(0)
  session.open()
  expect(connect).toHaveBeenCalledTimes(2)
  warn.mockRestore()
})

test('a session that does not open is logged and dropped; the next open tries again', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const { session, connect, onClient, refuse } = rig()
  session.open()
  await refuse()
  expect(warn).toHaveBeenCalled()
  expect(session.client).toBeUndefined()
  expect(onClient).not.toHaveBeenCalled()
  session.open()
  expect(connect).toHaveBeenCalledTimes(2)
  warn.mockRestore()
})

test('replaceWith drops the session at once and closes it once the caller has moved away', async () => {
  const { session, onChange, setUp } = rig()
  session.open()
  const client = await setUp()
  let moved!: () => void
  const replaced = session.replaceWith(new FakeClient(), new Promise<void>((resolve) => (moved = resolve)))
  expect(session.client).toBeUndefined()
  expect(client.listenerCount('sessionterminated')).toBe(0)
  await settle()
  expect(client.disconnectCount).toBe(0)

  moved()
  await replaced
  expect(client.disconnectCount).toBe(1)
  expect(onChange).not.toHaveBeenCalled()
})

test('replaceWith its own client changes nothing', async () => {
  const { session, setUp } = rig()
  session.open()
  const client = await setUp()
  await session.replaceWith(client, Promise.resolve())
  expect(session.client).toBe(client)
  expect(client.disconnectCount).toBe(0)
  expect(client.listenerCount('sessionterminated')).toBe(1)
})

test('a session replaced while it opens is closed once it sets up', async () => {
  const { session, onClient, setUp } = rig()
  session.open()
  await session.replaceWith(new FakeClient(), Promise.resolve())
  const late = await setUp()
  expect(late.disconnectCount).toBe(1)
  expect(onClient).not.toHaveBeenCalled()
})

test('close closes an open session and drops its listener', async () => {
  const { session, onChange, setUp } = rig()
  session.open()
  const client = await setUp()
  await session.close()
  expect(client.disconnectCount).toBe(1)
  expect(client.listenerCount('sessionterminated')).toBe(0)
  expect(session.client).toBeUndefined()
  client.terminate()
  expect(onChange).not.toHaveBeenCalled()
})
