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
import { expect, test } from 'vitest'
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
    publishNamespace: async () => ({ kind: 'requestOk' }),
    addOrUpdateTrack: (t: {
      fullTrackName: { toString(): string }
      trackSource: { live: typeof live extends Map<string, infer V> ? V : never }
    }) => {
      live.set(t.fullTrackName.toString(), t.trackSource.live)
      trackSources.set(t.fullTrackName.toString(), { trackAlias: BigInt(trackSources.size) })
    },
    publish: async () => ({ kind: 'publishOk', requestId: 1n }),
    publishDone: async () => {},
    unpublishNamespace: async () => {},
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
