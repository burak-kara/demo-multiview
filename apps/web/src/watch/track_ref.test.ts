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

import { FullTrackName, Tuple } from 'moqtail/model'
import { expect, test } from 'vitest'
import { trackOf } from './track_ref'

test('trackOf gives the source and track inside the prefix and undefined outside', () => {
  const inside = FullTrackName.tryNew(Tuple.fromUtf8Path('multiview/3f9a1c02/cam-1'), 'high')
  expect(trackOf('/multiview/3f9a1c02', inside)).toEqual({ sourceId: 'cam-1', track: 'high' })
  const other = FullTrackName.tryNew(Tuple.fromUtf8Path('multiview/aaaaaaaa/cam-1'), 'high')
  expect(trackOf('/multiview/3f9a1c02', other)).toBeUndefined()
  const prefixOnly = FullTrackName.tryNew(Tuple.fromUtf8Path('multiview/3f9a1c02'), 'high')
  expect(trackOf('/multiview/3f9a1c02', prefixOnly)).toBeUndefined()
})
