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

import { PublishDoneStatusCode, Tuple, type PublishDone } from 'moqtail/model'
import { beforeEach, expect, test, vi } from 'vitest'
import { SubscriberPriority } from './subscriber_priority'
import { cameraTuple, FakeClient } from './testing'

const NAMESPACE = cameraTuple(1)
const PUBLISH_DONE: PublishDone = {
  kind: 'publishDone',
  statusCode: PublishDoneStatusCode.TrackEnded,
  streamCount: 0n,
  errorReason: '',
}

let client: FakeClient
let updated: [bigint, number][]
let priority: SubscriberPriority

beforeEach(() => {
  client = new FakeClient()
  updated = []
  priority = new SubscriberPriority(NAMESPACE, 192, (id, p) => updated.push([id, p]))
  priority.attach(client)
})

test('sends REQUEST_UPDATE with the priority once the subscription is accepted, not before', async () => {
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.dataHeader()
  expect(client.updates).toEqual([])

  client.accept(4n)
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 192 }])
  // Reported once the update was sent
  await Promise.resolve()
  expect(updated).toEqual([[4n, 192]])

  client.dataHeader()
  expect(client.updates).toHaveLength(1)
})

test('ignores other namespaces', () => {
  client.sendSubscribe(6n, 'low', Tuple.fromUtf8Path('multiview/cam-2'))
  client.accept(6n)
  expect(client.updates).toEqual([])
})

test('a non-catalog track of the namespace is followed; the catalog is not', () => {
  client.sendSubscribe(2n, 'catalog', NAMESPACE)
  client.sendSubscribe(4n, 'mid', NAMESPACE)
  client.accept(2n)
  client.accept(4n)
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 192 }])
})

test('setPriority updates live subscriptions and skips ended ones', () => {
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.accept(4n)
  client.sendSubscribe(8n, 'high', NAMESPACE)
  client.accept(8n)
  client.end(4n)
  client.updates.length = 0

  priority.setPriority(64)
  expect(client.updates).toEqual([{ subscriptionRequestId: 8n, priority: 64 }])
})

test('a subscription accepted after setPriority gets the new priority', () => {
  client.sendSubscribe(4n, 'high', NAMESPACE)
  priority.setPriority(64)
  expect(client.updates).toEqual([])

  client.accept(4n)
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 64 }])
})

test('detach stops tracking the client', () => {
  priority.detach()
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.accept(4n)
  expect(client.updates).toEqual([])
})

test('SUBSCRIBE_OK alone sends no update; the first data header does', () => {
  vi.useFakeTimers()
  try {
    client.sendSubscribe(4n, 'high', NAMESPACE)

    client.emit('messagereceived', {
      kind: 'subscribeOk',
      trackAlias: 104n,
      parameters: {},
      trackProperties: [],
    } as never)
    // The client records the alias while it handles the message, after the event
    client.recordAlias(4n, 104n)
    vi.runAllTimers()
    expect(client.updates).toEqual([])

    client.dataHeader()
    expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 192 }])
  } finally {
    vi.useRealTimers()
  }
})

test('skips subscriptions that are ending: cancelled, or done at the publisher', () => {
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.accept(4n)
  client.sendSubscribe(8n, 'high', NAMESPACE)
  client.accept(8n)
  client.updates.length = 0

  client.request(4n).isCanceled = true
  client.request(8n).publishDone = PUBLISH_DONE
  priority.setPriority(64)

  expect(client.updates).toEqual([])
})

test('drops a waiting subscription that the publisher ended', () => {
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.request(4n).publishDone = PUBLISH_DONE

  client.accept(4n)

  expect(client.updates).toEqual([])
})

test('does not update a request whose alias a newer request now holds', () => {
  client.sendSubscribe(4n, 'low', NAMESPACE)
  client.subscriptionAliasMap.set(4n, 104n)
  client.subscriptions.set(104n, { requestId: 6n })

  client.dataHeader()

  expect(client.updates).toEqual([])
})
