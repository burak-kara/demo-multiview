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

test('parseViewerConfig clamps views', () => {
  expect(parseViewerConfig('').views).toBe(5)
  expect(parseViewerConfig('?views=0').views).toBe(1)
  expect(parseViewerConfig('?views=9').views).toBe(5)
  expect(parseViewerConfig('?views=abc').views).toBe(5)
})

test('parseViewerConfig reads the relay URL, with a local default', () => {
  expect(parseViewerConfig('').relayUrl).toBe('moqt://127.0.0.1:4433')
  expect(parseViewerConfig('?relay=moqt%3A%2F%2Frelay.example%3A4433').relayUrl).toBe('moqt://relay.example:4433')
})
