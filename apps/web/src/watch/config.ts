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

import { SESSION_PATTERN, sessionPrefix } from '../shell/session'

/** The viewer's settings, from the page URL. */
export interface ViewerConfig {
  relayUrl: string
  /** The session id from `?session=`; `undefined` when it is missing or invalid. */
  session: string | undefined
  /** The namespace prefix of the session (`multiview/<session>`); `undefined` without a session. */
  prefix: string | undefined
  /** Source IDs named in `?sources=`; empty when the viewer discovers them. */
  sources: string[]
}

const DEFAULT_RELAY = 'moqt://127.0.0.1:4433'
const MAX_SOURCES = 6

/** Reads `?relay=`, `?session=` (8 lowercase hex digits) and `?sources=` (comma-separated: trimmed, unique, the first six kept). */
export function parseViewerConfig(search: string): ViewerConfig {
  const params = new URLSearchParams(search)
  const names = (params.get('sources') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '')
  const requested = params.get('session') ?? ''
  const session = SESSION_PATTERN.test(requested) ? requested : undefined
  return {
    relayUrl: params.get('relay') || DEFAULT_RELAY,
    session,
    prefix: session === undefined ? undefined : sessionPrefix(session),
    sources: [...new Set(names)].slice(0, MAX_SOURCES),
  }
}
