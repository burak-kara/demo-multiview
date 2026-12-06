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

/** What the header shows for the session count. */
export interface SessionStatus {
  text: string
  /** `ok`: the expected single session; `warning`: not one; `connecting`: no client yet. */
  state: 'connecting' | 'ok' | 'warning'
}

/**
 * The header's session count. One shared session is the expectation; 0 is only a warning once a
 * client was seen (`seenClient`), as before the first one the viewer is still connecting.
 */
export function sessionStatus(count: number, seenClient: boolean): SessionStatus {
  if (count === 0 && !seenClient) return { text: 'connecting…', state: 'connecting' }
  return {
    text: `${count} WebTransport session${count === 1 ? '' : 's'}`,
    state: count === 1 ? 'ok' : 'warning',
  }
}
