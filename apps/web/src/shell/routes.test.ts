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
import { hrefFor, routeOf } from './routes'

test('routeOf: /publish with or without the slash is Publish, any other path is Watch', () => {
  expect(routeOf('/')).toBe('watch')
  expect(routeOf('/publish')).toBe('publish')
  expect(routeOf('/publish/')).toBe('publish')
  expect(routeOf('/nope')).toBe('watch')
})

test('hrefFor keeps session, sources and relay, and drops the other parameters', () => {
  expect(hrefFor('publish', '?session=3f9a1c02&sources=a&x=1')).toBe('/publish?session=3f9a1c02&sources=a')
  expect(hrefFor('watch', '?relay=moqt%3A%2F%2Fr%3A4433&x=1&sources=a&session=3f9a1c02')).toBe(
    '/?session=3f9a1c02&sources=a&relay=moqt%3A%2F%2Fr%3A4433',
  )
  expect(hrefFor('watch', '?x=1')).toBe('/')
  expect(hrefFor('publish', '')).toBe('/publish')
})
