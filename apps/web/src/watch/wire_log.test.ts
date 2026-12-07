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

import { expect, test } from 'vitest'
import { FullTrackName, RequestErrorCode, Tuple, type Message } from 'moqtail/model'
import { describe as describeMessage, formatRow, messageType, WireLog, type LogRow } from './wire_log'

const row = (n: number, sourceId?: string): LogRow => ({
  at: n,
  direction: 'out',
  type: 'SUBSCRIBE',
  text: `row ${n}`,
  ...(sourceId && { sourceId }),
})

test('messageType covers every message kind and both setup directions', () => {
  const kinds = [
    'goAway',
    'subscribe',
    'subscribeOk',
    'requestError',
    'requestUpdate',
    'publishDone',
    'fetch',
    'fetchOk',
    'trackStatus',
    'publishNamespace',
    'requestOk',
    'namespace',
    'namespaceDone',
    'subscribeNamespace',
    'subscribeTracks',
    'publish',
    'publishSkipped',
  ] satisfies Message['kind'][]
  const names = kinds.map((kind) => messageType(kind, 'in'))
  expect(names).toContain('SUBSCRIBE_OK')
  expect(names).toContain('PUBLISH_SKIPPED')
  expect(new Set(names).size).toBe(kinds.length)
  for (const name of names) expect(name).toMatch(/^[A-Z]+(_[A-Z]+)*$/)
  expect(messageType('setup', 'out')).toBe('CLIENT_SETUP')
  expect(messageType('setup', 'in')).toBe('SERVER_SETUP')
})

test('describe shows track, priority and SWITCH_FROM of a SUBSCRIBE', () => {
  const fullTrackName = FullTrackName.tryNew(Tuple.fromUtf8Path('multiview/cam-2'), 'high')
  const subscribe = (parameters: Extract<Message, { kind: 'subscribe' }>['parameters']): Message => ({
    kind: 'subscribe',
    requestId: 4n,
    fullTrackName,
    parameters,
  })
  const switchFrom = { requestId: 2n, mode: 0, publishDone: true } as never
  expect(describeMessage(subscribe({ subscriberPriority: 64, switchFrom }), 'multiview')).toBe(
    'cam-2/high prio 64 SWITCH_FROM',
  )
  expect(describeMessage(subscribe({}), 'multiview')).toBe('cam-2/high')
})

test('describe shows alias, error code and reason, and nothing for absent fields', () => {
  expect(describeMessage({ kind: 'subscribeOk', trackAlias: 7n, parameters: {}, trackProperties: [] })).toBe('alias 7')
  expect(describeMessage({ kind: 'requestOk', parameters: {}, trackProperties: [] })).toBe('')
  const error = describeMessage({
    kind: 'requestError',
    errorCode: RequestErrorCode.Unauthorized,
    retryInterval: 0n,
    reasonPhrase: 'no token',
  })
  expect(error).toBe('Unauthorized no token')
})

test('the log keeps the last 500 rows and filters by source', () => {
  const log = new WireLog()
  for (let n = 0; n < 502; n++) log.add(row(n, n % 2 === 0 ? 'cam-1' : 'cam-2'))
  expect(log.rows()).toHaveLength(500)
  expect(log.rows()[0]?.at).toBe(2)
  expect(log.rows('cam-1').every((r) => r.sourceId === 'cam-1')).toBe(true)
  expect(log.rows('cam-1')).toHaveLength(250)
})

test('rows added while paused are kept and shown on resume', () => {
  const log = new WireLog()
  log.add(row(1))
  log.paused = true
  log.add(row(2))
  expect(log.rows()).toHaveLength(1)
  log.paused = false
  expect(log.rows()).toHaveLength(2)
})

test('toText writes one line per row', () => {
  const log = new WireLog()
  log.add({ at: 12.4, direction: 'out', type: 'SUBSCRIBE', text: 'cam-1/high prio 64', requestId: 4n })
  log.add({ at: 40, direction: 'in', type: 'SUBSCRIBE_OK', text: 'alias 7', requestId: 4n, rttMs: 27.6 })
  expect(log.toText()).toBe(
    ['12  →  SUBSCRIBE  req 4 · cam-1/high prio 64', '40  ←  SUBSCRIBE_OK  req 4 · alias 7 · 28 ms'].join('\n'),
  )
})

test('toText with a source id writes only that source rows', () => {
  const log = new WireLog()
  log.add({ at: 1, direction: 'out', type: 'SUBSCRIBE', sourceId: 'cam-1', text: 'a' })
  log.add({ at: 2, direction: 'out', type: 'SUBSCRIBE', sourceId: 'cam-2', text: 'b' })
  expect(log.toText('cam-2')).toBe('2  →  SUBSCRIBE  b')
})

test('add and update emit change with the row they touched', () => {
  const log = new WireLog()
  const seen: LogRow[] = []
  log.on('change', (changed) => seen.push(changed))
  const added = log.add(row(1))
  expect(seen).toEqual([added])
  log.update(added, { sourceId: 'cam-1', rttMs: 5, text: 'x' })
  expect(seen).toHaveLength(2)
  expect(seen[1]).toBe(added)
  expect(added).toMatchObject({ sourceId: 'cam-1', rttMs: 5, text: 'x' })
})

test('formatRow gives the arrow, the request id, the text and the round-trip time', () => {
  expect(
    formatRow({ at: 40.4, direction: 'in', type: 'SUBSCRIBE_OK', text: 'alias 7', requestId: 4n, rttMs: 27.6 }),
  ).toEqual({
    time: '40',
    arrow: '←',
    type: 'SUBSCRIBE_OK',
    detail: 'req 4 · alias 7 · 28 ms',
  })
  expect(formatRow({ at: 1, direction: 'out', type: 'FETCH', text: '' })).toMatchObject({ arrow: '→', detail: '' })
  expect(formatRow({ at: 1, direction: 'note', type: 'SESSION', text: 'a' }).arrow).toBe('·')
})
