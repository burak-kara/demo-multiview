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
import type { MOQtailClient } from 'moqtail/client'
import type { KeyValuePair } from 'moqtail/model'
import { logger } from 'moqtail/util'
import { expect, test, vi } from 'vitest'
import { objectProperties, StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import type { EncodedFrame } from './encoder'

/** The hex of the track name `high`, as FullTrackName prints it. */
const HIGH_HEX = ':68696768'
const ids = (pairs: KeyValuePair[]) => pairs.map((p) => p.typeValue)

test('objectProperties: a key frame carries VideoConfig (0x0d), a delta frame does not', () => {
  const key = objectProperties({
    rendition: 'high',
    frameIndex: 0,
    key: true,
    timestampUs: 1000,
    data: new Uint8Array(1),
    description: new Uint8Array([1, 2]),
  })
  const delta = objectProperties({
    rendition: 'high',
    frameIndex: 1,
    key: false,
    timestampUs: 34333,
    data: new Uint8Array(1),
  })
  expect(ids(key)).toContain(0x0dn)
  expect(ids(delta)).not.toContain(0x0dn)
})

/** A stand-in client: accepts every request and keeps each track's live source. */
function fakeClient() {
  const live = new Map<string, { largestLocation?: { group: bigint; object: bigint } }>()
  const trackSources = new Map<string, { trackAlias: bigint }>()
  const client = {
    trackSources,
    publishNamespace: () => Promise.resolve({ kind: 'requestOk' }),
    addOrUpdateTrack: (t: {
      fullTrackName: { toString(): string }
      trackSource: { live: typeof live extends Map<string, infer V> ? V : never }
    }) => {
      live.set(t.fullTrackName.toString(), t.trackSource.live)
      trackSources.set(t.fullTrackName.toString(), { trackAlias: BigInt(trackSources.size) })
    },
    publish: () => Promise.resolve({ kind: 'publishOk', requestId: 1n }),
    publishDone: async () => {},
    unpublishNamespace: async () => {},
    removeTrack: () => {},
  }
  return { client: client as unknown as MOQtailClient, live }
}

test('StreamBroadcast.push: a test-ladder frame 20 lands in group 1, object 0', async () => {
  const { client, live } = fakeClient()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', LADDERS.test)
  await broadcast.start()
  const frame: EncodedFrame = {
    rendition: 'high',
    frameIndex: 20,
    key: true,
    timestampUs: 1,
    data: new Uint8Array(1),
  }
  broadcast.push(frame)
  await new Promise((r) => setTimeout(r, 0))
  const source = [...live.entries()].find(([name]) => name.endsWith(HIGH_HEX))?.[1]
  expect(source?.largestLocation).toMatchObject({ group: 1n, object: 0n })
  await broadcast.stop()
})

test('StreamBroadcast.push: a frame not sent leaves no gap in the object IDs', async () => {
  const { client, live } = fakeClient()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', LADDERS.test)
  await broadcast.start()
  const frame = (frameIndex: number): EncodedFrame => ({
    rendition: 'high',
    frameIndex,
    key: frameIndex === 21,
    timestampUs: frameIndex,
    data: new Uint8Array(1),
  })
  // Frame 20 starts group 1 but was dropped: frame 21, a key frame, is object 0, and 23 is object 1
  broadcast.push(frame(21))
  broadcast.push(frame(23))
  await new Promise((r) => setTimeout(r, 0))
  const source = [...live.entries()].find(([name]) => name.endsWith(HIGH_HEX))?.[1]
  expect(source?.largestLocation).toMatchObject({ group: 1n, object: 1n })
  await broadcast.stop()
})

const ladder = LADDERS.test
/** Catalog plus each rendition. */
const TRACK_COUNT = 1 + ladder.renditions.length

/** The fake client with spies on what a broadcast sends, and the stream of each track by name. */
function spied() {
  const { client } = fakeClient()
  const c = client as unknown as {
    publishNamespace: () => Promise<unknown>
    publishDone: () => Promise<void>
    unpublishNamespace: () => Promise<void>
    removeTrack: () => void
    addOrUpdateTrack: (t: { fullTrackName: { toString(): string }; trackSource: { live: unknown } }) => void
    trackSources: Map<string, { trackAlias: bigint }>
  }
  const streams = new Map<string, ReadableStream>()
  const add = c.addOrUpdateTrack
  c.addOrUpdateTrack = (t) => {
    streams.set(t.fullTrackName.toString(), (t.trackSource.live as { stream: ReadableStream }).stream)
    add(t)
  }
  const spies = {
    publishNamespace: vi.spyOn(c, 'publishNamespace'),
    publishDone: vi.spyOn(c, 'publishDone'),
    unpublishNamespace: vi.spyOn(c, 'unpublishNamespace'),
    removeTrack: vi.spyOn(c, 'removeTrack'),
  }
  return { client, c, streams, spies }
}

const highFrame: EncodedFrame = { rendition: 'high', frameIndex: 0, key: true, timestampUs: 1, data: new Uint8Array(1) }

test('stop closes, removes and withdraws every track even when one PUBLISH_DONE throws', async () => {
  const { client, streams, spies } = spied()
  const failure = new Error('PUBLISH_DONE failed')
  spies.publishDone.mockRejectedValueOnce(failure)
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  await expect(broadcast.stop()).rejects.toBe(failure)
  expect(spies.removeTrack).toHaveBeenCalledTimes(TRACK_COUNT)
  expect(spies.publishDone).toHaveBeenCalledTimes(TRACK_COUNT)
  expect(spies.unpublishNamespace).toHaveBeenCalledTimes(1)
  // every controller is closed: a stream drains its queued objects, then ends
  await new Promise((r) => setTimeout(r, 0))
  const high = [...streams.entries()].find(([name]) => name.endsWith(HIGH_HEX))![1]
  broadcast.push(highFrame)
  expect((await high.getReader().read()).done).toBe(true)
})

test('abandon closes the controllers and sends nothing', async () => {
  const { client, streams, spies } = spied()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  broadcast.abandon()
  expect(spies.publishDone).not.toHaveBeenCalled()
  expect(spies.unpublishNamespace).not.toHaveBeenCalled()
  expect(spies.removeTrack).not.toHaveBeenCalled()
  // the track source reads its stream until it ends, then releases it
  await new Promise((r) => setTimeout(r, 0))
  const high = [...streams.entries()].find(([name]) => name.endsWith(HIGH_HEX))![1]
  expect((await high.getReader().read()).done).toBe(true)
})

test('stop throws the first error and logs the others', async () => {
  const { client, spies } = spied()
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  const first = new Error('PUBLISH_DONE failed')
  const second = new Error('UNPUBLISH_NAMESPACE failed')
  spies.publishDone.mockRejectedValueOnce(first)
  spies.unpublishNamespace.mockRejectedValueOnce(second)
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  await expect(broadcast.stop()).rejects.toBe(first)
  expect(warn.mock.calls.map((call) => call.at(-1))).toEqual([second])
  warn.mockRestore()
})

test('abandon is final: a later stop sends nothing', async () => {
  const { client, spies } = spied()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  broadcast.abandon()
  await broadcast.stop()
  expect(spies.removeTrack).not.toHaveBeenCalled()
  expect(spies.publishDone).not.toHaveBeenCalled()
  expect(spies.unpublishNamespace).not.toHaveBeenCalled()
})

test('start that is aborted after PUBLISH_NAMESPACE withdraws the namespace and rejects', async () => {
  const { client, c, spies } = spied()
  let resolve!: (v: unknown) => void
  c['publishNamespace'] = () => new Promise((r) => (resolve = r))
  const abort = new AbortController()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  const started = broadcast.start(abort.signal)
  const reason = new Error('cancelled')
  abort.abort(reason)
  resolve({ kind: 'requestOk' })
  await expect(started).rejects.toBe(reason)
  expect(spies.unpublishNamespace).toHaveBeenCalledTimes(1)
  expect(broadcast.announceSent).toBe(true)
})

test('start that is aborted before PUBLISH_NAMESPACE sends nothing', async () => {
  const { client, spies } = spied()
  const abort = new AbortController()
  const reason = new Error('cancelled')
  abort.abort(reason)
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await expect(broadcast.start(abort.signal)).rejects.toBe(reason)
  expect(spies.publishNamespace).not.toHaveBeenCalled()
  expect(broadcast.announceSent).toBe(false)
})

test('a refused PUBLISH_NAMESPACE leaves announceSent false and sends no UNPUBLISH_NAMESPACE', async () => {
  const { client, c, spies } = spied()
  c['publishNamespace' as never] = (() => Promise.resolve({ kind: 'requestError' })) as never
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await expect(broadcast.start()).rejects.toThrow('rejected')
  expect(broadcast.announceSent).toBe(false)
  await broadcast.stop()
  expect(spies.unpublishNamespace).not.toHaveBeenCalled()
})

test('stop twice sends each PUBLISH_DONE and UNPUBLISH_NAMESPACE once', async () => {
  const { client, spies } = spied()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  await Promise.all([broadcast.stop(), broadcast.stop()])
  await broadcast.stop()
  expect(spies.publishDone).toHaveBeenCalledTimes(TRACK_COUNT)
  expect(spies.unpublishNamespace).toHaveBeenCalledTimes(1)
  expect(spies.removeTrack).toHaveBeenCalledTimes(TRACK_COUNT)
})

/** The hex of the track name `catalog`, as FullTrackName prints it. */
const CATALOG_HEX = ':636174616c6f67'
const TEN_SECONDS_MS = 10_000

/** A catalog object as the tests read it. */
type CatalogObject = { payload: Uint8Array | null }
/** The catalog track's source, as `addOrUpdateTrack` received it. */
interface CatalogSource {
  live: { onNewObject(listener: (o: CatalogObject) => void): void }
  past?: { getRange(): Promise<CatalogObject[]> }
}

/** A spied client that keeps the catalog track's source and every object sent on it live. */
function catalogSpied() {
  const spy = spied()
  const sent: CatalogObject[] = []
  const found: { source?: CatalogSource } = {}
  const add = spy.c.addOrUpdateTrack
  spy.c.addOrUpdateTrack = (t) => {
    add(t)
    if (!t.fullTrackName.toString().endsWith(CATALOG_HEX)) return
    found.source = t.trackSource as unknown as CatalogSource
    found.source.live.onNewObject((o) => void sent.push(o))
  }
  return { ...spy, sent, found }
}

test('the catalog is sent once', async () => {
  vi.useFakeTimers()
  try {
    const { client, sent } = catalogSpied()
    const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
    await broadcast.start()
    await vi.advanceTimersByTimeAsync(TEN_SECONDS_MS)
    expect(sent).toHaveLength(1)
    await broadcast.stop()
  } finally {
    vi.useRealTimers()
  }
})

test('the catalog track answers a FETCH from its cache', async () => {
  const { client, sent, found } = catalogSpied()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.start()
  await new Promise((r) => setTimeout(r, 0))
  const cached = await found.source?.past?.getRange()
  // The relay refills an evicted catalog group with a FETCH: the cache holds the object sent live
  expect(cached).toHaveLength(1)
  expect(cached?.[0]).toBe(sent[0])
  await broadcast.stop()
})

test('stop on a broadcast that never announced sends no UNPUBLISH_NAMESPACE', async () => {
  const { client, spies } = spied()
  const broadcast = new StreamBroadcast(client, 'multiview/abcd1234/quiz', 'quiz', ladder)
  await broadcast.stop()
  expect(spies.unpublishNamespace).not.toHaveBeenCalled()
  expect(spies.publishDone).not.toHaveBeenCalled()
})
