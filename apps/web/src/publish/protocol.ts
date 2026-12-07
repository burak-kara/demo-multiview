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

import type { SourceKind } from './config'

/**
 * Messages from the page to the publisher worker. `start` publishes one stream under its full
 * `namespace`; `frames` carries camera and screen frames, and is absent for a test pattern.
 * All streams share one connection, to the `relayUrl` of the start that opened it; the worker
 * closes it when its last stream ends, and the next `start` opens one to its own `relayUrl`.
 * A `start` to another relay while a stream still holds the connection fails, not announced.
 */
export type ToWorker =
  | {
      type: 'start'
      id: number
      relayUrl: string
      namespace: string
      label: string
      kind: SourceKind
      frames?: ReadableStream<VideoFrame>
    }
  | { type: 'stop'; id: number }

/**
 * Messages from the publisher worker to the page. `cancelled` answers a `stop` of a starting
 * stream that announced nothing: its name was never seen. `failed.announced` says that PUBLISH_NAMESPACE
 * was sent, so viewers may have seen the stream. A start that the relay does not answer within
 * `START_DEADLINE_MS` (10 s) fails. `stats` comes once a second per live stream, with `fps` the
 * frames encoded in the last second, `dropped` the ticks skipped since the start and `queue` the
 * largest encoder queue. `connection-lost` ends every starting and live stream, and is the only
 * message for them; the close after the last stream ended is not a loss and posts nothing.
 */
export type FromWorker =
  | { type: 'live'; id: number }
  | { type: 'stopped'; id: number }
  | { type: 'cancelled'; id: number }
  | { type: 'failed'; id: number; message: string; announced: boolean }
  | { type: 'stats'; id: number; fps: number; dropped: number; queue: number }
  | { type: 'connection-lost'; message: string }
