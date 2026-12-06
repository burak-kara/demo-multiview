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

import type { CodecChoice } from './config'

/** Messages from the page to the publisher worker. */
export type ToWorker =
  { type: 'start'; relayUrl: string; session: string; names: readonly string[]; codec: CodecChoice } | { type: 'stop' }

/** Messages from the publisher worker to the page. */
export type FromWorker =
  | { type: 'status'; text: string }
  | { type: 'stats'; framesEncoded: number; encodeQueue: number; droppedFrames: number }
  | { type: 'error'; message: string }
