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

import { logger } from 'moqtail/util'
import { parseViewerConfig } from './config'
import { MultiviewController } from './multiview'
import { RENDITION } from './role'
import { renderStats } from './stats'
import { View } from './view'

const LOG = 'viewer/main'
const STATS_INTERVAL_MS = 500

/** A switch waiting for its new main view to play the main rendition. */
interface PendingSwitch {
  view: View
  at: number
}

const MVP_VIEWS = 5
const config = parseViewerConfig(location.search)
const grid = byId('grid')
const statsPanel = byId('stats')
const views = Array.from({ length: MVP_VIEWS }, (_, i) => new View(i + 1, config.relayUrl, grid))
const controller = new MultiviewController(views, showMain)

let pendingSwitch: PendingSwitch | undefined
let lastSwitchMs: number | undefined

// View 1 is the main view from the start, so it subscribes to the main rendition at once. Not a
// switch: no switch delay is measured for it.
controller.setMain(0).catch((error: unknown) => logger.warn(LOG, 'view 1 did not become main', error))
for (const [index, view] of views.entries()) {
  view.start().catch((error: unknown) => logger.warn(LOG, `view ${view.index} did not start`, error))
  view.player.on('renditionchange', (_source, rendition) => {
    if (pendingSwitch?.view !== view || rendition.id !== RENDITION.main) return
    lastSwitchMs = performance.now() - pendingSwitch.at
    pendingSwitch = undefined
  })
  view.element.addEventListener('click', () => select(index))
}

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
  const key = Number.parseInt(event.key, 10)
  if (key >= 1 && key <= views.length) select(key - 1)
})

setInterval(() => renderStats(statsPanel, views, sessionCount(), lastSwitchMs), STATS_INTERVAL_MS)

/** Makes view `index` the main view; the switch delay runs from here to its first main-rendition object. */
function select(index: number): void {
  const view = views[index]
  if (!view) return

  if (index !== controller.mainIndex) pendingSwitch = { view, at: performance.now() }
  controller.setMain(index).catch((error: unknown) => logger.warn(LOG, `view ${view.index} did not become main`, error))
}

/** The layout of a swap: classes and pressed state only, no player is rebuilt. */
function showMain(mainIndex: number): void {
  for (const [index, view] of views.entries()) {
    view.element.classList.toggle('main', index === mainIndex)
    view.element.setAttribute('aria-pressed', String(index === mainIndex))
  }
}

/** The number of distinct MOQT sessions the views' players use. */
function sessionCount(): number {
  return new Set(views.map((v) => v.player.client).filter((client) => client !== undefined)).size
}

function byId(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} is missing from the page`)
  return el
}
