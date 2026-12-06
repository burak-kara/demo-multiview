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

import { CONNECTING, NO_SESSIONS, sessionsText, type SessionStatus } from '../shell/facts'

/**
 * The header's session count on Watch, from the distinct `clients` of the shown `views`. With no
 * view there is no connection ({@link NO_SESSIONS}). While views are shown, one shared session is
 * the expectation (`ok`) and any other count is a `warning`, except 0 before a client was seen
 * (`seenClient`): the viewer is then still connecting.
 */
export function sessionStatus(clients: number, views: number, seenClient: boolean): SessionStatus {
  if (views === 0) return NO_SESSIONS
  if (clients === 0 && !seenClient) return { text: CONNECTING, state: 'connecting' }
  return { text: sessionsText(clients), state: clients === 1 ? 'ok' : 'warning' }
}
