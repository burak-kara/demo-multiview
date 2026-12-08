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

import { MOQtailClient, SubscribeRequest } from 'moqtail/client'
import {
  FullTrackName,
  PublishDoneStatusCode,
  RequestErrorCode,
  Tuple,
  type Message,
  type PublishDone,
  type RequestError,
  type Setup,
  type SubscribeOk,
} from 'moqtail/model'
import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from 'vitest'
import { WireLog } from './wire_log'
import { WireLogFeed, type WireLogClient } from './wire_log_feed'
import { cameraTuple, FakeClient } from './testing'

/** Typecheck: the real client satisfies the structural subset. */
expectTypeOf<MOQtailClient>().toExtend<WireLogClient>()

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const prefix = Tuple.fromUtf8Path('multiview')
const setup = (onEnded?: (sourceId: string, track: string) => void) => {
  const log = new WireLog()
  const feed = new WireLogFeed(log, prefix, onEnded)
  const client = new FakeClient()
  feed.attach(client)
  return { log, feed, client }
}
const okMessage: Message = { kind: 'requestOk', parameters: {}, trackProperties: [] }
const errorMessage: RequestError = {
  kind: 'requestError',
  errorCode: RequestErrorCode.Unauthorized,
  retryInterval: 0n,
  reasonPhrase: 'no',
}
const okReply = (): SubscribeOk => ({ kind: 'subscribeOk', trackAlias: 77n, parameters: {}, trackProperties: [] })
const publishDone: PublishDone = {
  kind: 'publishDone',
  statusCode: PublishDoneStatusCode.TrackEnded,
  streamCount: 1n,
  errorReason: '',
}
/** The relay answers SUBSCRIBE `requestId`: the client emits the reply, then settles the request with it. */
const answer = (client: FakeClient, requestId: bigint, reply: SubscribeOk | RequestError): void => {
  client.emit('messagereceived', reply)
  client.request(requestId).resolve(reply)
}
/** Lets the settled requests' callbacks run, without advancing any timer. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
const notes = (log: WireLog) => log.rows().filter((row) => row.type === 'SUBSCRIPTION ENDED')
const update = (client: FakeClient, requestId: bigint, priority: number): void => {
  client.emit('messagesent', { kind: 'requestUpdate', requestId, parameters: { subscriberPriority: priority } })
}
const types = (log: WireLog) => log.rows().map((row) => row.type)

test('the first attach adds one SESSION note from serverSetup', () => {
  const log = new WireLog()
  const feed = new WireLogFeed(log, prefix)
  const client = new FakeClient()
  const serverSetup: Setup = { kind: 'setup', options: { moqtImplementation: 'moqtail-relay', maxRequestUpdates: 8n } }
  client.serverSetup = serverSetup
  feed.attach(client)
  feed.attach(client)
  expect(log.rows()).toHaveLength(1)
  expect(log.rows()[0]).toMatchObject({ direction: 'note', type: 'SESSION' })
  expect(log.rows()[0]?.text).toBe(
    'setup done before the viewer attached · SERVER_SETUP moqtail-relay · max request updates 8',
  )
  feed.attach(new FakeClient())
  expect(types(log)).toEqual(['SESSION', 'SESSION'])
})

test('messages are logged with their direction, request id and track', () => {
  const { log, client } = setup()
  client.sendSubscribe(4n, 'high', cameraTuple(2), 64)
  expect(log.rows().at(-1)).toMatchObject({
    direction: 'out',
    type: 'SUBSCRIBE',
    requestId: 4n,
    sourceId: 'cam-2',
    text: 'cam-2/high prio 64',
  })
})

test('pairs SUBSCRIBE_OK with its SUBSCRIBE through the reply object', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  answer(client, 5n, okReply())
  await settle()
  expect(log.rows().at(-1)).toMatchObject({ type: 'SUBSCRIBE_OK', requestId: 5n, sourceId: 'cam-1' })
  expect(log.rows().at(-1)?.rttMs).toBeDefined()
})

test('a SUBSCRIBE_OK whose request never settles stays unpaired', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.emit('messagereceived', okReply())
  await settle()
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
  expect(log.rows().at(-1)?.rttMs).toBeUndefined()
})

test('REQUEST_OK pairs only when one request waits', () => {
  const { log, client } = setup()
  update(client, 10n, 64)
  client.emit('messagereceived', okMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_OK', requestId: 10n })
  expect(log.rows().at(-1)?.rttMs).toBeDefined()

  update(client, 11n, 64)
  update(client, 12n, 64)
  client.emit('messagereceived', okMessage)
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
  client.emit('messagereceived', okMessage)
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
})

test('REQUEST_ERROR counts an unmatched SUBSCRIBE as waiting', () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 5n, sourceId: 'cam-1' })

  client.sendSubscribe(6n, 'high', cameraTuple(1))
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
})

test('requestUpdated names the source of a REQUEST_UPDATE row only when certain', () => {
  const { log, feed, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  update(client, 11n, 64)
  feed.requestUpdated(5n, 64)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_UPDATE', requestId: 11n, sourceId: 'cam-1' })
  expect(log.rows().at(-1)?.text).toBe('prio 64 · cam-1/high')

  update(client, 12n, 128)
  update(client, 13n, 128)
  feed.requestUpdated(5n, 128)
  expect(
    log
      .rows()
      .slice(-2)
      .map((row) => row.sourceId),
  ).toEqual([undefined, undefined])
})

test('a settled ambiguous group does not block later updates', () => {
  const { log, feed, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  update(client, 12n, 128)
  update(client, 13n, 128)
  feed.requestUpdated(5n, 128)
  feed.requestUpdated(5n, 128)
  expect(
    log
      .rows()
      .slice(-2)
      .map((row) => row.sourceId),
  ).toEqual([undefined, undefined])

  update(client, 14n, 128)
  feed.requestUpdated(5n, 128)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_UPDATE', requestId: 14n, sourceId: 'cam-1' })
})

test('an update whose SUBSCRIBE is gone is dropped and does not block later ones', () => {
  const { log, feed, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  update(client, 12n, 64)
  client.end(5n)
  feed.requestUpdated(5n, 64)
  expect(log.rows().at(-1)?.sourceId).toBeUndefined()

  client.sendSubscribe(6n, 'high', cameraTuple(2))
  update(client, 13n, 64)
  feed.requestUpdated(6n, 64)
  expect(log.rows().at(-1)).toMatchObject({ requestId: 13n, sourceId: 'cam-2' })
})

test('interleaved PUBLISH_DONE rows each get their own subscription', () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  client.sendSubscribe(15n, 'high', cameraTuple(3))
  const first = {
    kind: 'publishDone',
    statusCode: PublishDoneStatusCode.TrackEnded,
    streamCount: 1n,
    errorReason: 'a',
  } as const
  const second = {
    kind: 'publishDone',
    statusCode: PublishDoneStatusCode.TrackEnded,
    streamCount: 1n,
    errorReason: 'b',
  } as const
  client.emit('messagereceived', first)
  client.emit('messagereceived', second)
  client.emit('peerpublishdone', first, 14n)
  client.emit('peerpublishdone', second, 15n)
  const rows = log.rows().filter((row) => row.type === 'PUBLISH_DONE')
  expect(rows.map((row) => [row.requestId, row.sourceId])).toEqual([
    [14n, 'cam-2'],
    [15n, 'cam-3'],
  ])
})

test('attach replaces the earlier client', () => {
  const { log, feed, client } = setup()
  const next = new FakeClient()
  feed.attach(next)
  client.sendSubscribe(1n, 'high', cameraTuple(1))
  expect(types(log)).toEqual(['SESSION', 'SESSION'])
  next.sendSubscribe(2n, 'high', cameraTuple(1))
  expect(types(log)).toEqual(['SESSION', 'SESSION', 'SUBSCRIBE'])
  feed.detach()
  next.sendSubscribe(3n, 'high', cameraTuple(1))
  expect(log.rows()).toHaveLength(3)
})

test("notes SUBSCRIPTION ENDED when the request's done resolves", async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  client.request(14n).unsubscribe()
  client.request(14n).finish()
  await settle()
  expect(notes(log)).toHaveLength(1)
  expect(notes(log)[0]).toMatchObject({
    direction: 'note',
    type: 'SUBSCRIPTION ENDED',
    requestId: 14n,
    sourceId: 'cam-2',
    text: 'cam-2/low · STOP_SENDING (subscriber)',
  })
  expect(onEnded).toHaveBeenCalledExactlyOnceWith('cam-2', 'low')
  expect(vi.getTimerCount()).toBe(0)
})

test('a subscription sent with FORWARD 0 is noted but ends no lane', async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'catalog', cameraTuple(2), undefined, false)
  answer(client, 14n, okReply())
  await settle()
  client.request(14n).unsubscribe()
  client.request(14n).finish()
  await settle()
  expect(notes(log)).toHaveLength(1)
  expect(onEnded).not.toHaveBeenCalled()
})

test('a done with PUBLISH_DONE says publisher', async () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  const request = client.request(14n)
  request.publishDone = publishDone
  request.finish()
  await settle()
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · PUBLISH_DONE (publisher)')
})

test('a SUBSCRIBE whose PUBLISH_DONE arrived and whose request then ended names the publisher', async () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  const done = {
    kind: 'publishDone',
    statusCode: PublishDoneStatusCode.TrackEnded,
    streamCount: 1n,
    errorReason: 'switched',
  } as const
  client.emit('messagereceived', done)
  client.emit('peerpublishdone', done, 14n)
  client.request(14n).finish()
  await settle()
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · PUBLISH_DONE (publisher)')
})

test('a switched-away SUBSCRIBE ends with its own done, the new one stays', async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  const switchTo = {
    kind: 'subscribe',
    requestId: 15n,
    fullTrackName: FullTrackName.tryNew(cameraTuple(2), 'high'),
    parameters: { switchFrom: { requestId: 14n, mode: 0, publishDone: true } },
  } as const
  client.requests.set(15n, new SubscribeRequest(switchTo))
  client.emit('messagesent', switchTo)
  answer(client, 15n, okReply())
  await settle()
  client.request(14n).publishDone = publishDone
  client.request(14n).finish()
  await settle()
  expect(notes(log).map((row) => row.requestId)).toEqual([14n])
  expect(notes(log)[0]?.text).toBe('cam-2/low · PUBLISH_DONE (publisher)')
  expect(onEnded).toHaveBeenCalledExactlyOnceWith('cam-2', 'low')
  client.request(15n).finish()
  await settle()
  expect(notes(log).map((row) => row.requestId)).toEqual([14n, 15n])
  expect(onEnded).toHaveBeenLastCalledWith('cam-2', 'high')
})

test('an unsubscribe says STOP_SENDING', async () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  client.request(14n).unsubscribe()
  client.request(14n).finish()
  await settle()
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · STOP_SENDING (subscriber)')
})

test('a request stream that closes says request stream closed', async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  client.request(14n).finish()
  await settle()
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · request stream closed')
  expect(onEnded).toHaveBeenCalledExactlyOnceWith('cam-2', 'low')
})

test('a local session close adds no SUBSCRIPTION ENDED note', async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  // closeSession finishes every request, then emits sessionterminated, in the same task
  client.request(14n).finish()
  client.terminate()
  await settle()
  expect(notes(log)).toHaveLength(0)
  expect(onEnded).not.toHaveBeenCalled()
})

test('a SUBSCRIPTION ENDED note shows its request id once, in requestId', async () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, okReply())
  await settle()
  client.request(14n).finish()
  await settle()
  const note = log.rows().at(-1)
  expect(note?.requestId).toBe(14n)
  expect(note?.text).not.toContain('req 14')
  expect(log.toText().split('\n').at(-1)).toContain('req 14 · cam-2/low')
  expect(log.toText().split('\n').at(-1)).not.toContain('req 14 · req 14')
})

test('a PUBLISH_DONE row gets the source and track of its subscription', () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  const done = {
    kind: 'publishDone',
    statusCode: PublishDoneStatusCode.TrackEnded,
    streamCount: 1n,
    errorReason: 'switched',
  } as const
  client.emit('messagereceived', done)
  client.emit('peerpublishdone', done, 14n)
  const row = log.rows().at(-1)
  expect(row).toMatchObject({ type: 'PUBLISH_DONE', sourceId: 'cam-2' })
  expect(row?.text).toContain('cam-2/low')
  // A PUBLISH_DONE of an unknown request stays without a source
  client.emit('messagereceived', done)
  client.emit('peerpublishdone', done, 99n)
  expect(log.rows().at(-1)?.sourceId).toBeUndefined()
})

test('a SUBSCRIBE refused or cancelled before its reply adds no note', async () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(client, 14n, errorMessage)
  await settle()
  client.request(14n).finish()
  client.sendSubscribe(15n, 'low', cameraTuple(3))
  client.request(15n).finish()
  await settle()
  expect(log.rows().find((row) => row.type === 'REQUEST_ERROR')?.requestId).toBe(14n)
  expect(types(log)).not.toContain('SUBSCRIPTION ENDED')
  expect(onEnded).not.toHaveBeenCalled()
})

test('a SUBSCRIBE accepted without a logged reply still gets its note', async () => {
  const { log, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  // The reply settles the request, but no SUBSCRIBE_OK row was logged for it
  client.request(14n).resolve(okReply())
  await settle()
  client.request(14n).finish()
  await settle()
  expect(types(log)).toEqual(['SESSION', 'SUBSCRIBE', 'SUBSCRIPTION ENDED'])
})

test('a REQUEST_ERROR for a SUBSCRIBE is not paired with a waiting REQUEST_UPDATE', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  update(client, 11n, 64)
  answer(client, 5n, errorMessage)
  await settle()
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 5n, sourceId: 'cam-1' })
})

test('an ambiguous REQUEST_OK keeps a SUBSCRIBE waiting', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  update(client, 11n, 64)
  update(client, 12n, 64)
  client.emit('messagereceived', okMessage)
  update(client, 13n, 64)
  answer(client, 5n, errorMessage)
  await settle()
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 5n })
})

test('an ended request no longer makes a later REQUEST_ERROR ambiguous', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.request(5n).finish()
  await settle()
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 11n })
})

test('a SUBSCRIBE the client does not track is an ordinary heuristic candidate', async () => {
  const { log, client } = setup()
  // GOAWAY: the client sends the SUBSCRIBE again under a new request ID that it does not track
  client.emit('messagesent', {
    kind: 'subscribe',
    requestId: 20n,
    fullTrackName: FullTrackName.tryNew(cameraTuple(1), 'high'),
    parameters: {},
  })
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
  update(client, 13n, 64)
  client.emit('messagereceived', errorMessage)
  await settle()
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 13n })
})

test('a FETCH never makes a later REQUEST_ERROR ambiguous', () => {
  const { log, client } = setup()
  client.emit('messagesent', {
    kind: 'fetch',
    requestId: 3n,
    fullTrackName: FullTrackName.tryNew(cameraTuple(1), 'high'),
    parameters: {},
  })
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 11n })
})

test('SUBSCRIBE_OK still pairs after an ambiguous reply cleared the waiting set', async () => {
  const { log, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  const reply = okReply()
  client.emit('messagereceived', reply)
  const ok = log.rows().at(-1)
  update(client, 11n, 64)
  update(client, 12n, 64)
  client.emit('messagereceived', okMessage)
  client.request(5n).resolve(reply)
  await settle()
  expect(ok).toMatchObject({ type: 'SUBSCRIBE_OK', requestId: 5n, sourceId: 'cam-1' })
  expect(ok?.rttMs).toBeDefined()
})

test('settlements of a replaced client are ignored', async () => {
  const { log, feed, client } = setup()
  client.sendSubscribe(14n, 'low', cameraTuple(2))
  // The next session numbers its requests from the start too, so it reuses the id
  const next = new FakeClient()
  feed.attach(next)
  expect(log.rows().at(-1)?.type).toBe('SESSION')
  next.sendSubscribe(14n, 'low', cameraTuple(2))
  answer(next, 14n, okReply())
  await settle()
  const count = log.rows().length

  const request = client.request(14n)
  request.resolve(errorMessage)
  request.finish()
  await settle()
  expect(log.rows()).toHaveLength(count)

  next.request(14n).finish()
  await settle()
  expect(notes(log)).toHaveLength(1)
})
