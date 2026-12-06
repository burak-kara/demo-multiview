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

/** The relay of the build (`VITE_RELAY_URL`), else the local one. */
export const DEFAULT_RELAY: string = import.meta.env.VITE_RELAY_URL ?? 'moqt://127.0.0.1:4433'

/** A session id: 8 lowercase hex digits. One publisher page start makes one session. */
export const SESSION_PATTERN = /^[0-9a-f]{8}$/

/** The root of every namespace of the demo. */
const ROOT = 'multiview'

/** A new session id from 4 random bytes; `random` fills the array it is given (tests pass a fixed one). */
export function newSessionId(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => {
    crypto.getRandomValues(bytes)
    return bytes
  },
): string {
  return Array.from(random(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The namespace prefix that a viewer subscribes to for a session: `multiview/<session>`. */
export function sessionPrefix(session: string): string {
  return `${ROOT}/${session}`
}

/** The MOQT namespace of one stream, as a `/`-separated path: `multiview/<session>/<channel>`. */
export function streamNamespace(session: string, channel: string): string {
  return `${sessionPrefix(session)}/${channel}`
}

/** The relay URL of `?relay=` when it is not empty, else `fallback`. */
export function relayOf(search: string, fallback: string): string {
  return new URLSearchParams(search).get('relay') || fallback
}

/** The session Watch shows: `?session=` when it is valid, else the page's own; `own` when it is the page's own. */
export function watchSession(search: string, own: string): { id: string; own: boolean } {
  const requested = new URLSearchParams(search).get('session') ?? ''
  const id = SESSION_PATTERN.test(requested) ? requested : own
  return { id, own: id === own }
}

/** The URL query of Watch on the own session: `search` without `session`, `sources` and `relay`. */
export function mineSearch(search: string): string {
  const params = new URLSearchParams(search)
  for (const name of ['session', 'sources', 'relay']) params.delete(name)
  const query = params.toString()
  return query === '' ? '' : `?${query}`
}

/**
 * The relay Watch dials: on the own session, the relay the page publishes to (`publishRelay`);
 * on a shared session, `?relay=` or the default. Watch only receives, so a shared link may name
 * its relay; publishing never follows `?relay=`.
 */
export function watchRelay(search: string, ownSession: string, publishRelay: string): string {
  return watchSession(search, ownSession).own ? publishRelay : relayOf(search, DEFAULT_RELAY)
}

/**
 * The link that watches `channels` of `session`: `<origin>/?session=<id>&sources=<channels>`, and
 * `&relay=<relay>` when `relay` is not the default; `undefined` without a channel. The viewer
 * discovers further channels only once a view plays (MOQtail finding #31), so the link names the
 * live ones. Channel names hold only `a-z`, `0-9` and `-`, so they need no encoding.
 */
export function shareLink(
  origin: string,
  session: string,
  channels: readonly string[],
  relay?: string,
): string | undefined {
  if (channels.length === 0) return undefined
  const link = `${origin}/?session=${session}&sources=${channels.join(',')}`
  return relay === undefined || relay === DEFAULT_RELAY ? link : `${link}&relay=${encodeURIComponent(relay)}`
}
