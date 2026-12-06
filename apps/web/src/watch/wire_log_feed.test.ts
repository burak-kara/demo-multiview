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

import { MOQtailClient } from 'moqtail/client'
import { FullTrackName, Tuple, type Message, type Setup } from 'moqtail/model'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { WireLog } from './wire_log'
import { WireLogFeed, type WireLogClient } from './wire_log_feed'
import { cameraTuple, FakeClient } from './testing'

/** Typecheck: the real client satisfies the structural subset. */
const _realClient = (client: MOQtailClient): WireLogClient => client
void _realClient

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const prefix = Tuple.fromUtf8Path('multiview')
const setup = (onEnded?: (sourceId: string, track: string, at: number) => void) => {
  const log = new WireLog()
  const feed = new WireLogFeed(log, prefix, onEnded)
  const client = new FakeClient()
  feed.attach(client)
  return { log, feed, client }
}
const okMessage: Message = { kind: 'requestOk', parameters: {}, trackProperties: [] }
const errorMessage: Message = { kind: 'requestError', errorCode: 1, retryInterval: 0n, reasonPhrase: 'no' }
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
  client.subscribe(4n, 'high', cameraTuple(2), 64)
  expect(log.rows().at(-1)).toMatchObject({
    direction: 'out',
    type: 'SUBSCRIBE',
    requestId: 4n,
    sourceId: 'cam-2',
    text: 'cam-2/high prio 64',
  })
})

test('SUBSCRIBE_OK pairs through its alias', () => {
  const { log, client } = setup()
  client.subscribe(5n, 'high', cameraTuple(1))
  vi.advanceTimersByTime(22)
  client.emit('messagereceived', { kind: 'subscribeOk', trackAlias: 77n, parameters: {}, trackProperties: [] })
  client.recordAlias(5n, 77n)
  vi.advanceTimersByTime(0)
  expect(log.rows().at(-1)).toMatchObject({ type: 'SUBSCRIBE_OK', requestId: 5n, sourceId: 'cam-1', rttMs: 22 })
})

test('SUBSCRIBE_OK stays unpaired when its alias is unknown', () => {
  const { log, client } = setup()
  client.subscribe(5n, 'high', cameraTuple(1))
  client.emit('messagereceived', { kind: 'subscribeOk', trackAlias: 77n, parameters: {}, trackProperties: [] })
  vi.advanceTimersByTime(0)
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
  client.subscribe(5n, 'high', cameraTuple(1))
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 5n, sourceId: 'cam-1' })

  client.subscribe(6n, 'high', cameraTuple(1))
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)?.requestId).toBeUndefined()
})

test('requestUpdated names the source of a REQUEST_UPDATE row only when certain', () => {
  const { log, feed, client } = setup()
  client.subscribe(5n, 'high', cameraTuple(1))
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
  client.subscribe(5n, 'high', cameraTuple(1))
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
  client.subscribe(5n, 'high', cameraTuple(1))
  update(client, 12n, 64)
  client.end(5n)
  feed.requestUpdated(5n, 64)
  expect(log.rows().at(-1)?.sourceId).toBeUndefined()

  client.subscribe(6n, 'high', cameraTuple(2))
  update(client, 13n, 64)
  feed.requestUpdated(6n, 64)
  expect(log.rows().at(-1)).toMatchObject({ requestId: 13n, sourceId: 'cam-2' })
})

test('interleaved PUBLISH_DONE rows each get their own subscription', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  client.subscribe(15n, 'high', cameraTuple(3))
  const first = { kind: 'publishDone', statusCode: 2, streamCount: 1n, errorReason: 'a' } as const
  const second = { kind: 'publishDone', statusCode: 2, streamCount: 1n, errorReason: 'b' } as const
  client.emit('messagereceived', first as never)
  client.emit('messagereceived', second as never)
  client.emit('peerpublishdone', first as never, 14n)
  client.emit('peerpublishdone', second as never, 15n)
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
  client.subscribe(1n, 'high', cameraTuple(1))
  expect(types(log)).toEqual(['SESSION', 'SESSION'])
  next.subscribe(2n, 'high', cameraTuple(1))
  expect(types(log)).toEqual(['SESSION', 'SESSION', 'SUBSCRIBE'])
  feed.detach()
  next.subscribe(3n, 'high', cameraTuple(1))
  expect(log.rows()).toHaveLength(3)
})

test('a cancelled SUBSCRIBE gets one SUBSCRIPTION ENDED note', () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.subscribe(14n, 'low', cameraTuple(2))
  client.recordAlias(14n, 114n)
  client.end(14n)
  vi.advanceTimersByTime(100)
  const notes = log.rows().filter((row) => row.type === 'SUBSCRIPTION ENDED')
  expect(notes).toHaveLength(1)
  expect(notes[0]).toMatchObject({
    direction: 'note',
    type: 'SUBSCRIPTION ENDED',
    approximate: true,
    text: 'cam-2/low · STOP_SENDING (subscriber)',
  })
  expect(onEnded).toHaveBeenCalledExactlyOnceWith('cam-2', 'low', notes[0]?.at)
  vi.advanceTimersByTime(100)
  expect(log.rows().filter((row) => row.type === 'SUBSCRIPTION ENDED')).toHaveLength(1)
})

test('a SUBSCRIBE ended by PUBLISH_DONE names the publisher', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  client.recordAlias(14n, 114n)
  const request = client.request(14n)
  request.publishDone = { kind: 'publishDone', statusCode: 2, streamCount: 1n, errorReason: '' }
  request.isCanceled = true
  vi.advanceTimersByTime(100)
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · PUBLISH_DONE (publisher)')
})

test('a SUBSCRIBE whose PUBLISH_DONE arrived and whose request then went names the publisher', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  client.recordAlias(14n, 114n)
  const done = { kind: 'publishDone', statusCode: 2, streamCount: 1n, errorReason: 'switched' } as const
  client.emit('messagereceived', done as never)
  client.emit('peerpublishdone', done as never, 14n)
  client.end(14n)
  vi.advanceTimersByTime(100)
  expect(log.rows().at(-1)?.text).toBe('cam-2/low · PUBLISH_DONE (publisher)')
})

test('a SUBSCRIPTION ENDED note shows its request id once, in requestId', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  client.recordAlias(14n, 114n)
  client.end(14n)
  vi.advanceTimersByTime(100)
  const note = log.rows().at(-1)
  expect(note?.requestId).toBe(14n)
  expect(note?.text).not.toContain('req')
  expect(log.toText().split('\n').at(-1)).toContain('req 14 · cam-2/low')
  expect(log.toText().split('\n').at(-1)).not.toContain('req 14 · req 14')
})

test('a PUBLISH_DONE row gets the source and track of its subscription', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  const done = { kind: 'publishDone', statusCode: 2, streamCount: 1n, errorReason: 'switched' } as const
  client.emit('messagereceived', done as never)
  client.emit('peerpublishdone', done as never, 14n)
  const row = log.rows().at(-1)
  expect(row).toMatchObject({ type: 'PUBLISH_DONE', sourceId: 'cam-2' })
  expect(row?.text).toContain('cam-2/low')
  // A PUBLISH_DONE of an unknown request stays without a source
  client.emit('messagereceived', done as never)
  client.emit('peerpublishdone', done as never, 99n)
  expect(log.rows().at(-1)?.sourceId).toBeUndefined()
})

test('the interval stops on detach', () => {
  const { log, feed, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  feed.detach()
  client.end(14n)
  vi.advanceTimersByTime(300)
  expect(types(log)).toEqual(['SESSION', 'SUBSCRIBE'])
})

test('a refused SUBSCRIBE gets no SUBSCRIPTION ENDED note', () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.subscribe(14n, 'low', cameraTuple(2))
  client.emit('messagereceived', errorMessage)
  client.end(14n)
  vi.advanceTimersByTime(100)
  expect(types(log)).not.toContain('SUBSCRIPTION ENDED')
  expect(onEnded).not.toHaveBeenCalled()
})

test('a SUBSCRIBE that vanishes without an alias gets no note', () => {
  const onEnded = vi.fn()
  const { log, client } = setup(onEnded)
  client.subscribe(14n, 'low', cameraTuple(2))
  client.end(14n)
  vi.advanceTimersByTime(100)
  expect(types(log)).not.toContain('SUBSCRIPTION ENDED')
  expect(onEnded).not.toHaveBeenCalled()
})

test('a SUBSCRIBE accepted before the check but never paired still gets its note', () => {
  const { log, client } = setup()
  client.subscribe(14n, 'low', cameraTuple(2))
  client.recordAlias(14n, 114n)
  vi.advanceTimersByTime(100)
  client.end(14n)
  vi.advanceTimersByTime(100)
  expect(types(log)).toContain('SUBSCRIPTION ENDED')
})

test('an ended request no longer makes a later REQUEST_ERROR ambiguous', () => {
  const { log, client } = setup()
  client.subscribe(5n, 'high', cameraTuple(1))
  client.end(5n)
  vi.advanceTimersByTime(100)
  update(client, 11n, 64)
  client.emit('messagereceived', errorMessage)
  expect(log.rows().at(-1)).toMatchObject({ type: 'REQUEST_ERROR', requestId: 11n })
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

test('SUBSCRIBE_OK still pairs after an ambiguous reply cleared the waiting set', () => {
  const { log, client } = setup()
  client.subscribe(5n, 'high', cameraTuple(1))
  client.emit('messagereceived', { kind: 'subscribeOk', trackAlias: 77n, parameters: {}, trackProperties: [] })
  const ok = log.rows().at(-1)
  update(client, 11n, 64)
  update(client, 12n, 64)
  client.emit('messagereceived', okMessage)
  client.recordAlias(5n, 77n)
  vi.advanceTimersByTime(0)
  expect(ok).toMatchObject({ type: 'SUBSCRIBE_OK', requestId: 5n, sourceId: 'cam-1' })
  expect(ok?.rttMs).toBeDefined()
})
