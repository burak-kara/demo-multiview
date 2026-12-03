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

import type { ClientEvents, SubscribeUpdateOptions } from 'moqtail/client'
import { FullTrackName, Tuple } from 'moqtail/model'
import { Emitter } from 'moqtail/util'
import { beforeEach, expect, test } from 'vitest'
import { SubscriberPriority } from './subscriber_priority'

const NAMESPACE = Tuple.fromUtf8Path('multiview/cam-1')

class FakeClient extends Emitter<ClientEvents> {
  readonly requests = new Map<bigint, unknown>()
  readonly subscriptionAliasMap = new Map<bigint, bigint>()
  readonly updates: SubscribeUpdateOptions[] = []

  subscribeUpdate(args: SubscribeUpdateOptions): Promise<void> {
    this.updates.push(args)
    return Promise.resolve()
  }

  /** The player sends a SUBSCRIBE: the request is in flight, its alias not yet known. */
  subscribe(requestId: bigint, name: string, namespace = NAMESPACE): void {
    this.requests.set(requestId, {})
    const fullTrackName = FullTrackName.tryNew(namespace, name)
    this.emit('messagesent', { kind: 'subscribe', requestId, fullTrackName, parameters: {} } as never)
  }

  /** SUBSCRIBE_OK was handled, then a data stream of any track opened. */
  accept(requestId: bigint): void {
    this.subscriptionAliasMap.set(requestId, requestId + 100n)
    this.dataHeader()
  }

  dataHeader(): void {
    this.emit('dataevent', { kind: 'header', direction: 'in', stream: 'subgroup', streamId: 1, at: 0 })
  }

  end(requestId: bigint): void {
    this.requests.delete(requestId)
  }
}

let client: FakeClient
let updated: [bigint, number][]
let priority: SubscriberPriority

beforeEach(() => {
  client = new FakeClient()
  updated = []
  priority = new SubscriberPriority(NAMESPACE, ['high', 'low'], 192, (id, p) => updated.push([id, p]))
  priority.attach(client)
})

test('sends REQUEST_UPDATE with the priority once the subscription is accepted, not before', async () => {
  client.subscribe(4n, 'low')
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

test('ignores other namespaces and tracks outside the list', () => {
  client.subscribe(2n, 'catalog')
  client.subscribe(6n, 'low', Tuple.fromUtf8Path('multiview/cam-2'))
  client.accept(2n)
  client.accept(6n)
  expect(client.updates).toEqual([])
})

test('setPriority updates live subscriptions and skips ended ones', () => {
  client.subscribe(4n, 'low')
  client.accept(4n)
  client.subscribe(8n, 'high')
  client.accept(8n)
  client.end(4n)
  client.updates.length = 0

  priority.setPriority(64)
  expect(client.updates).toEqual([{ subscriptionRequestId: 8n, priority: 64 }])
})

test('a subscription accepted after setPriority gets the new priority', () => {
  client.subscribe(4n, 'high')
  priority.setPriority(64)
  expect(client.updates).toEqual([])

  client.accept(4n)
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 64 }])
})

test('detach stops tracking the client', () => {
  priority.detach()
  client.subscribe(4n, 'low')
  client.accept(4n)
  expect(client.updates).toEqual([])
})

test('sends the update once SUBSCRIBE_OK is handled, without waiting for data', async () => {
  client.subscribe(4n, 'high')

  client.emit('messagereceived', {
    kind: 'subscribeOk',
    trackAlias: 104n,
    parameters: {},
    trackProperties: [],
  } as never)
  // The client records the alias while it handles the message, after the event
  client.subscriptionAliasMap.set(4n, 104n)
  expect(client.updates).toEqual([])

  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(client.updates).toEqual([{ subscriptionRequestId: 4n, priority: 192 }])
})
