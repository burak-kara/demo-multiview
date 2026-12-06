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

import { Tuple } from 'moqtail/model'
import { formatMsfUrl } from 'moqtail/player'
import { logger } from 'moqtail/util'
import { EMPTY_TEXT, MultiviewApp } from './app'
import { parseViewerConfig } from './config'
import { SourceDirectory } from './discovery'
import './elements/mv_player'
import './elements/mv_timeline'
import './elements/mv_wire_log'
import { sessionStatus } from './sessions'
import { SourceView } from './source_view'
import { TimelineModel } from './timeline_model'
import { WireLog } from './wire_log'

const LOG = 'viewer/main'
/** True once any view's player held a client (declared before `app.start()`, which calls `showSessions`). */
let seenClient = false

const config = parseViewerConfig(location.search)
const player = document.querySelector('mv-player')
if (!player) throw new Error('<mv-player> is missing from the page')
const timeline = document.querySelector('mv-timeline')
if (!timeline) throw new Error('<mv-timeline> is missing from the page')
const wireLog = document.querySelector('mv-wire-log')
if (!wireLog) throw new Error('<mv-wire-log> is missing from the page')
const log = new WireLog()
wireLog.log = log
const model = new TimelineModel({ timeOrigin: performance.timeOrigin })
timeline.model = model
const relayHost = document.getElementById('relay-host')
if (relayHost) relayHost.textContent = hostOf(config.relayUrl)

const { prefix } = config
if (prefix === undefined) {
  // No valid ?session=: start nothing
  player.setEmpty(EMPTY_TEXT)
} else {
  const app = new MultiviewApp(
    { sources: config.sources, prefix },
    {
      player,
      directory: new SourceDirectory(Tuple.fromUtf8Path(prefix)),
      model,
      timeline,
      log,
      wireLog,
      showSessions,
      storage: pageStorage(),
      createView: (sourceId) => {
        const namespace = Tuple.fromUtf8Path(`${prefix}/${sourceId}`)
        return new SourceView(sourceId, formatMsfUrl(config.relayUrl, namespace, 'catalog'), namespace)
      },
      now: () => performance.now(),
    },
  )

  // The player is on the page and defined by now, so the empty state is not reset by its first connection
  if (config.sources.length === 0) player.setEmpty(EMPTY_TEXT)
  app.start().catch((error: unknown) => logger.warn(LOG, 'the viewer did not start', error))
}

/** `localStorage`, or `undefined` where the page may not use it (the layout is then not kept). */
function pageStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch (error) {
    logger.warn(LOG, 'localStorage is not available: the layout is not kept', error)
    return undefined
  }
}

/** The host and port of the relay URL, or the URL itself when it has none. */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** The header's session count: one shared session is the expectation, anything else is a warning. */
function showSessions(count: number): void {
  const item = document.getElementById('sessions')
  if (!item) return
  seenClient ||= count > 0
  const { text, state } = sessionStatus(count, seenClient)
  item.textContent = text
  item.classList.toggle('ok', state === 'ok')
  item.classList.toggle('warning', state === 'warning')
}
