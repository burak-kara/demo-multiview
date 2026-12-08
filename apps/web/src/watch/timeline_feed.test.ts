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
import { Tuple } from 'moqtail/model'
import { expect, expectTypeOf, test, vi } from 'vitest'
import { TimelineFeed, type FeedClient } from './timeline_feed'
import { TimelineModel } from './timeline_model'
import { cameraTuple, FakeClient } from './testing'

/** Typecheck: the real client satisfies the structural subset. */
expectTypeOf<MOQtailClient>().toExtend<FeedClient>()

const setup = () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  const feed = new TimelineFeed(model, Tuple.fromUtf8Path('multiview'))
  const client = new FakeClient()
  feed.attach(client)
  return { model, feed, client }
}
const keys = (model: TimelineModel) => model.lanes(performance.now()).map((lane) => lane.key)
const now = () => performance.now()

test('a header that names its track makes a lane', () => {
  const { model, client } = setup()
  client.header({ streamId: 1, at: now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(keys(model)).toEqual(['cam-1/high'])
})

test('a header without a track name is resolved through its alias', () => {
  const { model, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.recordAlias(5n, 77n)
  client.header({ streamId: 1, at: now(), alias: 77n })
  client.object({ streamId: 1, at: now(), payloadLength: 10 })
  const [lane] = model.lanes(now())
  expect(lane?.key).toBe('cam-1/high')
  expect(lane?.bars[0]?.objects).toBe(1)
})

test('a stream that opens before its alias keeps its bar', () => {
  const { model, client } = setup()
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.header({ streamId: 1, at: 100, alias: 77n })
  client.object({ streamId: 1, at: 110, payloadLength: 10 })
  expect(model.lanes(now()).flatMap((lane) => lane.bars)).toEqual([])
  client.recordAlias(5n, 77n)
  client.object({ streamId: 1, at: 120, payloadLength: 20 })
  client.streamEnd(1, 130)
  const [lane] = model.lanes(130)
  expect(lane?.key).toBe('cam-1/high')
  expect(lane?.bars[0]).toMatchObject({ start: 100, end: 130, objects: 1, bytes: 20 })
})

test('a stream that never resolves is dropped at its end', () => {
  const { model, client } = setup()
  client.header({ streamId: 1, at: 100, alias: 99n })
  client.streamEnd(1, 110)
  client.recordAlias(5n, 99n)
  client.sendSubscribe(5n, 'high', cameraTuple(1))
  client.object({ streamId: 1, at: 120, payloadLength: 10 })
  expect(model.lanes(now()).flatMap((lane) => lane.bars)).toEqual([])
})

test('a track outside the prefix is ignored', () => {
  const { model, client } = setup()
  client.header({ streamId: 1, at: now(), track: { namespace: Tuple.fromUtf8Path('other/cam-1'), name: 'high' } })
  client.sendSubscribe(1n, 'high', Tuple.fromUtf8Path('other/cam-1'))
  expect(model.lanes(now())).toEqual([])
})

test('SUBSCRIBE puts a marker, SWITCH_FROM names it', () => {
  const { model, client } = setup()
  client.sendSubscribe(1n, 'high', cameraTuple(1))
  client.emit('messagesent', {
    kind: 'subscribe',
    requestId: 2n,
    fullTrackName: client.request(1n).fullTrackName,
    parameters: { switchFrom: { requestId: 1n, mode: 0, publishDone: true } },
  } as never)
  const labels = model.lanes(now())[0]?.markers.map((marker) => marker.label)
  expect(labels).toEqual(['SUBSCRIBE', 'SUBSCRIBE SWITCH_FROM'])
})

test('requestUpdated puts a REQUEST_UPDATE marker on the track of the SUBSCRIBE', () => {
  const { model, feed, client } = setup()
  client.sendSubscribe(1n, 'low', cameraTuple(2))
  feed.requestUpdated(1n, 64)
  const lane = model.lanes(now())[0]
  expect(lane?.key).toBe('cam-2/low')
  expect(lane?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE', 'REQUEST_UPDATE 64'])
})

test('the SUBSCRIBE priority and each REQUEST_UPDATE set the current priority of the lane', () => {
  const { model, feed, client } = setup()
  client.sendSubscribe(1n, 'low', cameraTuple(2), 192)
  expect(model.lanes(now())[0]?.priority).toBe(192)
  feed.requestUpdated(1n, 64)
  expect(model.lanes(now())[0]?.priority).toBe(64)
})

test('the priority comes back when a pruned lane is revived', () => {
  const model = new TimelineModel({ timeOrigin: 0, lingerMs: 0 })
  const feed = new TimelineFeed(model, Tuple.fromUtf8Path('multiview'))
  const client = new FakeClient()
  feed.attach(client)
  client.sendSubscribe(1n, 'low', cameraTuple(2), 192)
  const at = now()
  client.header({ streamId: 1, at, track: { namespace: cameraTuple(2), name: 'low' } })
  expect(model.lanes(at + 10)).toEqual([])
  client.header({ streamId: 2, at: at + 20, track: { namespace: cameraTuple(2), name: 'low' } })
  expect(model.lanes(at + 20)[0]?.priority).toBe(192)
})

test('requestUpdated for an unknown request does nothing', () => {
  const { model, feed } = setup()
  feed.requestUpdated(9n, 64)
  expect(keys(model)).toEqual([])
})

test('onTrack is called for each header and marker with the track', () => {
  const model = new TimelineModel({ timeOrigin: 0 })
  const seen: string[] = []
  const feed = new TimelineFeed(model, Tuple.fromUtf8Path('multiview'), (track) =>
    seen.push(`${track.sourceId}/${track.track}`),
  )
  const client = new FakeClient()
  feed.attach(client)
  client.sendSubscribe(1n, 'low', cameraTuple(2))
  client.header({ streamId: 1, at: now(), track: { namespace: cameraTuple(2), name: 'low' } })
  expect(seen).toEqual(['cam-2/low', 'cam-2/low'])
})

test('PUBLISH_DONE puts a marker and ends the lane', () => {
  const { model, client } = setup()
  client.sendSubscribe(1n, 'high', cameraTuple(1))
  client.emit('peerpublishdone', { kind: 'publishDone', statusCode: 0, streamCount: 0n, errorReason: '' } as never, 1n)
  const lane = model.lanes(now())[0]
  expect(lane?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE', 'PUBLISH_DONE'])
  expect(lane?.endedAt).toBeDefined()
})

test('a SUBSCRIBE sent with FORWARD 0 makes no lane', () => {
  const { model, client } = setup()
  client.sendSubscribe(1n, 'catalog', cameraTuple(1), undefined, false)
  expect(keys(model)).toEqual([])
})

test('PUBLISH_DONE of a subscription sent with FORWARD 0 leaves the lane of the track', () => {
  const { model, client } = setup()
  client.sendSubscribe(1n, 'catalog', cameraTuple(1))
  client.sendSubscribe(2n, 'catalog', cameraTuple(1), undefined, false)
  client.emit('peerpublishdone', { kind: 'publishDone', statusCode: 0, streamCount: 0n, errorReason: '' } as never, 2n)
  const lane = model.lanes(now())[0]
  expect(lane?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE'])
  expect(lane?.endedAt).toBeUndefined()
})

test('endLane marks a lane once', () => {
  const { model, feed, client } = setup()
  client.sendSubscribe(1n, 'high', cameraTuple(1))
  const at = now()
  feed.endLane('cam-1', 'high', at)
  feed.endLane('cam-1', 'high', at + 5)
  const lane = model.lanes(now())[0]
  expect(lane?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE', 'ENDED'])
  expect(lane?.endedAt).toBe(at)
})

test('endLane leaves a lane that PUBLISH_DONE ended, and a lane that does not exist', () => {
  const { model, feed, client } = setup()
  client.sendSubscribe(1n, 'high', cameraTuple(1))
  client.emit('peerpublishdone', { kind: 'publishDone', statusCode: 0, streamCount: 0n, errorReason: '' } as never, 1n)
  const done = model.lanes(now())[0]?.endedAt
  feed.endLane('cam-1', 'high', now() + 5)
  feed.endLane('cam-9', 'high', now())
  const lanes = model.lanes(now())
  expect(lanes.map((lane) => lane.key)).toEqual(['cam-1/high'])
  expect(lanes[0]?.markers.map((marker) => marker.label)).toEqual(['SUBSCRIBE', 'PUBLISH_DONE'])
  expect(lanes[0]?.endedAt).toBe(done)
})

test('attach replaces the earlier client', () => {
  const { model, feed, client: old } = setup()
  const next = new FakeClient()
  feed.attach(next)
  old.header({ streamId: 1, at: now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(keys(model)).toEqual([])
  next.header({ streamId: 2, at: now(), track: { namespace: cameraTuple(2), name: 'high' } })
  expect(keys(model)).toEqual(['cam-2/high'])
})

test('attaching the same client again changes nothing', () => {
  const { model, feed, client } = setup()
  const on = vi.spyOn(client, 'on')
  feed.attach(client)
  expect(on).not.toHaveBeenCalled()
  client.header({ streamId: 1, at: now(), track: { namespace: cameraTuple(1), name: 'high' } })
  client.object({ streamId: 1, at: now(), payloadLength: 10 })
  expect(model.lanes(now())[0]?.bars[0]?.objects).toBe(1)
})

test('detach stops the feed', () => {
  const { model, feed, client } = setup()
  feed.detach()
  client.header({ streamId: 1, at: now(), track: { namespace: cameraTuple(1), name: 'high' } })
  expect(keys(model)).toEqual([])
})
