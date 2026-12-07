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

import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { WireLog, type LogRow } from '../wire_log'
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
afterEach(() => vi.restoreAllMocks())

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
  log.update(added, { rttMs: 22.4 })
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
  // The owner (the app) sets log.paused; the element only asks for it.
  element.addEventListener('pausechange', (event) => {
    const { paused } = (event as CustomEvent<{ paused: boolean }>).detail
    seen.push(paused)
    log.paused = paused
  })
  button(element, 'pause').click()
  expect(seen).toEqual([true])
  expect(log.paused).toBe(true)
  expect(button(element, 'pause').textContent).toBe('resume')
  await frame()
  log.add({ at: 50, direction: 'out', type: 'FETCH', text: '' })
  await frame()
  expect(rows()).toHaveLength(3)
  button(element, 'pause').click()
  expect(seen).toEqual([true, false])
  await frame()
  expect(rows()).toHaveLength(4)
})

test('"pause" alone does not freeze the log: the owner does', () => {
  const { element, log } = rig()
  button(element, 'pause').click()
  expect(log.paused).toBe(false)
  expect(button(element, 'pause').textContent).toBe('pause')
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

test('draws nothing while the log does not change', async () => {
  const spy = vi.spyOn(globalThis, 'requestAnimationFrame')
  rig()
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(spy).not.toHaveBeenCalled()
})

test('a burst past the limit draws once and keeps the last rows', async () => {
  const log = new WireLog(3)
  const element = document.createElement('multiview-wire-log')
  element.log = log
  document.body.append(element)
  const spy = vi.spyOn(globalThis, 'requestAnimationFrame')
  for (let n = 1; n <= 5; n++) log.add({ at: n, direction: 'out', type: 'FETCH', text: `row ${n}` })
  await frame()
  expect(spy).toHaveBeenCalledTimes(2) // one for the burst, one for this test's own frame
  expect([...element.querySelectorAll('li')].map((li) => li.querySelector('.detail')?.textContent)).toEqual([
    'row 3',
    'row 4',
    'row 5',
  ])
})

test('rows dropped from the head leave the list from the head, without a rebuild', async () => {
  const log = new WireLog(2)
  const element = document.createElement('multiview-wire-log')
  element.log = log
  document.body.append(element)
  log.add({ at: 1, direction: 'out', type: 'FETCH', text: 'a' })
  log.add({ at: 2, direction: 'out', type: 'FETCH', text: 'b' })
  await frame()
  const [, kept] = element.querySelectorAll('li')
  const rebuild = vi.spyOn(element.querySelector('ol')!, 'replaceChildren')
  log.add({ at: 3, direction: 'out', type: 'FETCH', text: 'c' })
  await frame()
  expect(rebuild).not.toHaveBeenCalled()
  expect(element.querySelectorAll('li')[0]).toBe(kept)
  expect(element.querySelectorAll('li')).toHaveLength(2)
})

test('a row that update touched is redrawn, and others are left alone', async () => {
  const { log, rows } = rig()
  await frame()
  const [first, second] = rows()
  const [row] = log.rows('cam-1')
  log.update(row as LogRow, { sourceId: 'cam-9', text: 'changed' })
  await frame()
  expect(rows()[0]).toBe(first)
  expect(rows()[1]).toBe(second)
  expect(second?.textContent).toContain('changed')
  expect((second as HTMLElement).dataset['source']).toBe('cam-9')
})

test('stops listening to the log when it is replaced and when it is removed', async () => {
  const { element, log } = rig()
  await frame()
  const spy = vi.spyOn(globalThis, 'requestAnimationFrame')
  element.log = new WireLog()
  log.add({ at: 99, direction: 'out', type: 'FETCH', text: '' })
  element.remove()
  log.add({ at: 100, direction: 'out', type: 'FETCH', text: '' })
  await frame()
  expect(spy).toHaveBeenCalledTimes(1) // this test's own frame
})

test('new rows do not scroll a list the user scrolled up', async () => {
  const { log, element } = rig()
  await frame()
  const list = element.querySelector('ol')!
  Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true })
  Object.defineProperty(list, 'clientHeight', { value: 100, configurable: true })
  let top = 0
  Object.defineProperty(list, 'scrollTop', {
    get: () => top,
    set: (value: number) => (top = value),
    configurable: true,
  })
  list.dispatchEvent(new Event('scroll'))
  log.add({ at: 60, direction: 'out', type: 'FETCH', text: 'more' })
  await frame()
  expect(top).toBe(0)
  top = 900
  list.dispatchEvent(new Event('scroll'))
  log.add({ at: 61, direction: 'out', type: 'FETCH', text: 'more' })
  await frame()
  expect(top).toBe(1000)
})

test('the paused setter shows the log state without a click and does not write it', () => {
  const { element, log } = rig()
  log.paused = true
  element.paused = false
  expect(button(element, 'pause').textContent).toBe('resume')
  expect(log.paused).toBe(true)
  log.paused = false
  element.paused = true
  expect(button(element, 'pause').textContent).toBe('pause')
  expect(log.paused).toBe(false)
})

test('more changes than the log keeps, with no frame, still draw the right rows', async () => {
  const log = new WireLog(3)
  const element = document.createElement('multiview-wire-log')
  element.log = log
  document.body.append(element)
  // A hidden tab runs no frame: hold the callback back while the rows arrive.
  const held: FrameRequestCallback[] = []
  const requestFrame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    held.push(callback)
    return held.length
  })
  for (let n = 1; n <= 10; n++) log.add({ at: n, direction: 'out', type: 'FETCH', text: `row ${n}` })
  requestFrame.mockRestore()
  expect(held).toHaveLength(1)
  held[0]!(0)
  const details = [...element.querySelectorAll('li .detail')].map((detail) => detail.textContent)
  expect(details).toEqual(['row 8', 'row 9', 'row 10'])
})
