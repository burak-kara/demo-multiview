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

import { beforeEach, expect, test, vi } from 'vitest'
import { WireLog } from '../wire_log'
import { MultiviewWireLog } from './multiview_wire_log'

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

function rig() {
  const log = new WireLog()
  log.add({ at: 0, direction: 'note', type: 'SESSION', text: 'setup done' })
  log.add({ at: 12, direction: 'out', type: 'SUBSCRIBE', requestId: 2n, sourceId: 'cam-1', text: 'cam-1/high prio 64' })
  log.add({ at: 30, direction: 'out', type: 'SUBSCRIBE', requestId: 4n, sourceId: 'cam-2', text: 'cam-2/high prio 64' })
  const element = document.createElement('multiview-wire-log')
  element.log = log
  document.body.append(element)
  const rows = () => [...element.querySelectorAll('.row')]
  return { log, element, rows }
}

const button = (element: MultiviewWireLog, name: string) => element.querySelector<HTMLButtonElement>(`button.${name}`)!

beforeEach(() => document.body.replaceChildren())

test('rows render with type and text', async () => {
  const { element, rows } = rig()
  expect(element).toBeInstanceOf(MultiviewWireLog)
  await frame()
  expect(rows()).toHaveLength(3)
  expect(rows()[1]?.querySelector('.type')?.textContent).toBe('SUBSCRIBE')
  expect(rows()[1]?.textContent).toContain('cam-1/high prio 64')
  expect(rows()[1]?.querySelector('.dir')?.textContent).toBe('→')
  expect(rows()[0]?.classList.contains('note')).toBe(true)
  expect(rows()[1]?.querySelector('.type')?.getAttribute('title')).toBe('SUBSCRIBE')
})

test('rows added later are appended, and a changed row is redrawn', async () => {
  const { log, rows } = rig()
  await frame()
  const added = { at: 40, direction: 'in' as const, type: 'SUBSCRIBE_OK', text: 'alias 1' }
  log.add(added)
  await frame()
  expect(rows()).toHaveLength(4)
  expect(rows()[3]?.querySelector('.dir')?.textContent).toBe('←')
  Object.assign(added, { rttMs: 22.4 })
  await frame()
  expect(rows()[3]?.textContent).toContain('22 ms')
})

test('filter shows only the rows of that source; clearing shows all', async () => {
  const { element, rows } = rig()
  element.filter('cam-2')
  await frame()
  expect(rows().map((row) => row.querySelector('.type')?.textContent)).toEqual(['SUBSCRIBE'])
  expect(rows()[0]?.textContent).toContain('cam-2')
  element.filter(undefined)
  await frame()
  expect(rows()).toHaveLength(3)
})

test('"only" follows the selected source: disabled with none, toggles the filter', async () => {
  const { element, rows } = rig()
  const only = button(element, 'only')
  expect(only.disabled).toBe(true)
  element.selected = 'cam-1'
  expect(only.disabled).toBe(false)
  expect(only.textContent).toBe('only cam-1')
  only.click()
  await frame()
  expect(rows()).toHaveLength(1)
  expect(only.textContent).toBe('show all')
  only.click()
  await frame()
  expect(rows()).toHaveLength(3)
})

test('"pause" dispatches pausechange and freezes the log; a second press resumes', async () => {
  const { element, log, rows } = rig()
  const seen: boolean[] = []
  element.addEventListener('pausechange', (event) =>
    seen.push((event as CustomEvent<{ paused: boolean }>).detail.paused),
  )
  button(element, 'pause').click()
  expect(seen).toEqual([true])
  expect(log.paused).toBe(true)
  await frame()
  log.add({ at: 50, direction: 'out', type: 'FETCH', text: '' })
  await frame()
  expect(rows()).toHaveLength(3)
  button(element, 'pause').click()
  expect(seen).toEqual([true, false])
  await frame()
  expect(rows()).toHaveLength(4)
})

test('"copy" writes the log as text to the clipboard', () => {
  const { element, log } = rig()
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  button(element, 'copy').click()
  expect(writeText).toHaveBeenCalledWith(log.toText())
})

test('"copy" writes only the filtered rows', () => {
  const { element, log } = rig()
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  element.filter('cam-2')
  button(element, 'copy').click()
  expect(writeText).toHaveBeenCalledWith(log.toText('cam-2'))
  expect(writeText).not.toHaveBeenCalledWith(log.toText())
})

test('"copy" without a clipboard does not throw', () => {
  const { element } = rig()
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  expect(() => button(element, 'copy').click()).not.toThrow()
})

test('hovering a row dispatches hoversource; leaving clears it; highlight marks rows', async () => {
  const { element, rows } = rig()
  await frame()
  const seen: (string | undefined)[] = []
  element.addEventListener('hoversource', (event) =>
    seen.push((event as CustomEvent<{ sourceId?: string }>).detail.sourceId),
  )
  rows()[1]!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
  rows()[1]!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
  rows()[0]!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
  element.querySelector('.rows')!.dispatchEvent(new MouseEvent('pointerleave'))
  expect(seen).toEqual(['cam-1', undefined])
  element.highlight('cam-2')
  expect(rows().map((row) => row.classList.contains('highlighted'))).toEqual([false, false, true])
  element.highlight(undefined)
  expect(rows().some((row) => row.classList.contains('highlighted'))).toBe(false)
})
