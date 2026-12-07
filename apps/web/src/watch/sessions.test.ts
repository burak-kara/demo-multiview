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
import { sessionStatus } from './sessions'

test('no view is no connection: 0 WebTransport sessions, not marked', () => {
  expect(sessionStatus(0, 0, false)).toEqual({ text: '0 WebTransport sessions', state: 'idle' })
  expect(sessionStatus(0, 0, true)).toEqual({ text: '0 WebTransport sessions', state: 'idle' })
})

test('the discovery session alone, with no view, is one session: ok', () => {
  expect(sessionStatus(1, 0, false)).toEqual({ text: '1 WebTransport session', state: 'ok' })
})

test('no client yet is neutral: the viewer is still connecting', () => {
  expect(sessionStatus(0, 2, false)).toEqual({ text: 'connecting…', state: 'connecting' })
})

test('one session is ok', () => {
  expect(sessionStatus(1, 2, false)).toEqual({ text: '1 WebTransport session', state: 'ok' })
})

test('two or more sessions warn', () => {
  expect(sessionStatus(2, 2, true)).toEqual({ text: '2 WebTransport sessions', state: 'warning' })
})

test('views that lost the session they had warn', () => {
  expect(sessionStatus(0, 1, true)).toEqual({ text: '0 WebTransport sessions', state: 'warning' })
})
