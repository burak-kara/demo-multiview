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

import { afterEach, expect, test } from 'vitest'
import { PublishService } from '../publish/service'
import {
  DEFAULT_RELAY,
  mineSearch,
  newSessionId,
  relayOf,
  SESSION_PATTERN,
  sessionPrefix,
  shareLink,
  streamNamespace,
  watchRelay,
  watchSession,
} from './session'

test('newSessionId: 4 random bytes as 8 lowercase hex digits', () => {
  expect(newSessionId(() => new Uint8Array([0x3f, 0x9a, 0x1c, 0x02]))).toBe('3f9a1c02')
})

test('newSessionId: the default source gives a valid id', () => {
  expect(newSessionId()).toMatch(SESSION_PATTERN)
})

test('streamNamespace and sessionPrefix build the namespace paths', () => {
  expect(streamNamespace('3f9a1c02', 'news')).toBe('multiview/3f9a1c02/news')
  expect(sessionPrefix('3f9a1c02')).toBe('multiview/3f9a1c02')
})

test('SESSION_PATTERN rejects upper case and the wrong length', () => {
  expect(SESSION_PATTERN.test('3f9a1c02')).toBe(true)
  expect(SESSION_PATTERN.test('3F9A1C02')).toBe(false)
  expect(SESSION_PATTERN.test('3f9a1c0')).toBe(false)
})

test('relayOf: ?relay= when it is not empty, else the fallback', () => {
  expect(relayOf('?relay=moqt://a', 'moqt://b')).toBe('moqt://a')
  expect(relayOf('?relay=', 'moqt://b')).toBe('moqt://b')
  expect(relayOf('', 'moqt://b')).toBe('moqt://b')
})

test('watchSession: a valid ?session= is shared, else the own session', () => {
  expect(watchSession('?session=7b20e4d1', '3f9a1c02')).toEqual({ id: '7b20e4d1', own: false })
  expect(watchSession('', '3f9a1c02')).toEqual({ id: '3f9a1c02', own: true })
  expect(watchSession('?session=bad', '3f9a1c02')).toEqual({ id: '3f9a1c02', own: true })
})

test('watchSession: ?session= equal to the own session is own', () => {
  expect(watchSession('?session=3f9a1c02', '3f9a1c02')).toEqual({ id: '3f9a1c02', own: true })
})

test('shareLink: the session and the live channels; none without a channel', () => {
  expect(shareLink('https://x', '3f9a1c02', ['news', 'quiz'])).toBe('https://x/?session=3f9a1c02&sources=news,quiz')
  expect(shareLink('https://x', '3f9a1c02', [])).toBeUndefined()
})

test('shareLink: names a relay other than the default', () => {
  expect(shareLink('https://x', '3f9a1c02', ['news'], 'moqt://r:4433')).toBe(
    'https://x/?session=3f9a1c02&sources=news&relay=moqt%3A%2F%2Fr%3A4433',
  )
  expect(shareLink('https://x', '3f9a1c02', ['news'], DEFAULT_RELAY)).toBe('https://x/?session=3f9a1c02&sources=news')
})

test('watchRelay: the own session uses the publish relay, not ?relay=', () => {
  expect(watchRelay('', '3f9a1c02', 'moqt://r:4433')).toBe('moqt://r:4433')
  expect(watchRelay('?relay=moqt://evil:4433', '3f9a1c02', DEFAULT_RELAY)).toBe(DEFAULT_RELAY)
})

test('watchRelay: a foreign session uses ?relay=, else the default', () => {
  expect(watchRelay('?session=7b20e4d1&relay=moqt://r:4433', '3f9a1c02', 'moqt://mine:4433')).toBe('moqt://r:4433')
  expect(watchRelay('?session=7b20e4d1', '3f9a1c02', 'moqt://mine:4433')).toBe(DEFAULT_RELAY)
})

test('mineSearch: drops session, sources and relay, keeps the rest', () => {
  expect(mineSearch('?session=7b20e4d1&sources=news,quiz&relay=moqt%3A%2F%2Fr&x=1')).toBe('?x=1')
  expect(mineSearch('?session=7b20e4d1&sources=news')).toBe('')
  expect(mineSearch('')).toBe('')
})

afterEach(() => history.replaceState(null, '', '/'))

test('a relay edit on Publish keeps the relay that Watch dials for a shared session', () => {
  const shared: [search: string, relay: string][] = [
    ['?session=7b20e4d1&sources=a', DEFAULT_RELAY],
    ['?session=7b20e4d1&sources=a&relay=moqt%3A%2F%2Ff%3A4433', 'moqt://f:4433'],
  ]
  for (const [search, relay] of shared) {
    history.replaceState(null, '', `/publish${search}`)
    const service = new PublishService({
      session: '3f9a1c02',
      worker: { postMessage: () => undefined, addEventListener: () => undefined },
      capture: {
        camera: () => Promise.reject(new Error('no camera in tests')),
        screen: () => Promise.reject(new Error('no screen in tests')),
        frames: () => new ReadableStream<VideoFrame>(),
      },
    })
    expect(service.setRelay('moqt://b:4433')).toBe(true)
    expect(location.search).toBe(search)
    expect(watchRelay(location.search, service.session, service.relayUrl)).toBe(relay)
  }
})
