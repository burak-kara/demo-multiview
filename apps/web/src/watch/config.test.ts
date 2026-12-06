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
import { parseViewerConfig } from './config'

test('sources come from ?sources=, trimmed, unique, at most six', () => {
  expect(parseViewerConfig('?sources= cam-1,cam-2,,cam-1').sources).toEqual(['cam-1', 'cam-2'])
  expect(parseViewerConfig('?sources=a,b,c,d,e,f,g,h').sources).toHaveLength(6)
})

test('no parameters: default relay, no session, no prefix, no sources', () => {
  expect(parseViewerConfig('')).toEqual({
    relayUrl: 'moqt://127.0.0.1:4433',
    session: undefined,
    prefix: undefined,
    sources: [],
  })
})

test('?session= gives the session prefix; an invalid id gives none', () => {
  expect(parseViewerConfig('?session=3f9a1c02')).toMatchObject({ session: '3f9a1c02', prefix: 'multiview/3f9a1c02' })
  expect(parseViewerConfig('?session=bad')).toMatchObject({ session: undefined, prefix: undefined })
})

test('parseViewerConfig reads the relay URL, with a local default', () => {
  expect(parseViewerConfig('').relayUrl).toBe('moqt://127.0.0.1:4433')
  expect(parseViewerConfig('?relay=moqt%3A%2F%2Frelay.example%3A4433').relayUrl).toBe('moqt://relay.example:4433')
})
