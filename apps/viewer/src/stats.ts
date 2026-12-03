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

import type { View } from './view'

const NONE = '–'
const COLUMNS = ['Camera', 'Role', 'Rendition', 'Priority', 'State']

/**
 * Writes the stats panel: the number of MOQT sessions and the latest switch delay, then one row
 * per view with its role, rendition, latest SUBSCRIBER_PRIORITY and state.
 */
export function renderStats(
  el: HTMLElement,
  views: readonly View[],
  sessions: number,
  lastSwitchMs: number | undefined,
): void {
  const summary = document.createElement('p')
  const switchText = lastSwitchMs === undefined ? NONE : `${Math.round(lastSwitchMs)} ms`
  summary.textContent = `sessions: ${sessions} · last switch: ${switchText}`

  const table = document.createElement('table')
  table.append(row('th', COLUMNS))
  for (const view of views) {
    table.append(
      row('td', [view.label, view.role, view.rendition ?? NONE, String(view.lastPriority ?? NONE), view.state]),
    )
  }

  el.replaceChildren(summary, table)
}

function row(cell: 'th' | 'td', values: readonly string[]): HTMLTableRowElement {
  const tr = document.createElement('tr')
  for (const value of values) {
    const td = document.createElement(cell)
    td.textContent = value
    tr.append(td)
  }
  return tr
}
