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
import { buildCatalog } from './catalog'
import { LADDERS } from './config'

test('buildCatalog: MSF-01 LOC catalog, one renderGroup, renditions in one altGroup', () => {
  const c = buildCatalog('news', LADDERS.camera)
  expect(c.version).toBe('draft-01')
  expect(c.tracks.map((t) => t.name)).toEqual(['high', 'low'])
  for (const t of c.tracks)
    expect(t).toMatchObject({
      packaging: 'loc',
      role: 'video',
      isLive: true,
      renderGroup: 1,
      altGroup: 1,
      label: 'news',
      codec: 'avc1.42e01f',
      framerate: 30,
      initRef: 'vcfg',
    })
  expect(c.tracks[0]).toMatchObject({ width: 1280, height: 720, bitrate: 2_000_000 })
  expect(c.tracks[1]).toMatchObject({ width: 320, height: 180, bitrate: 250_000 })
  expect(c.initDataList).toEqual([{ id: 'vcfg', type: 'object-property', data: '0d' }])
})
test('buildCatalog: the test ladder has three tracks at 10 fps', () => {
  const c = buildCatalog('quiz', LADDERS.test)
  expect(c.tracks.map((t) => t.name)).toEqual(['high', 'mid', 'low'])
  for (const t of c.tracks) expect(t).toMatchObject({ framerate: 10, label: 'quiz' })
  expect(c.tracks[1]).toMatchObject({ width: 640, height: 360, bitrate: 350_000 })
})
