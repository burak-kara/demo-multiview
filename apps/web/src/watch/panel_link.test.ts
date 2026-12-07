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

import { beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { MultiviewView } from './elements/multiview_view'
import './elements/multiview_player'
import './elements/multiview_timeline'
import './elements/multiview_view'
import './elements/multiview_wire_log'
import { preset } from './grid'
import { PanelLink } from './panel_link'
import { installMotionTokens } from './testing'
import { WireLog } from './wire_log'

/** A player with the views of `ids`, both panels, and a link between them. */
function rig(ids: string[] = ['cam-1', 'cam-2']) {
  const player = document.createElement('multiview-player')
  const timeline = document.createElement('multiview-timeline')
  const wireLog = document.createElement('multiview-wire-log')
  document.body.append(player, timeline, wireLog)
  const log = new WireLog()
  wireLog.log = log
  const views = new Map<string, MultiviewView>()
  const sourceIds = new WeakMap<Element, string>()
  for (const id of ids) {
    const view = document.createElement('multiview-view')
    view.label = id
    player.addView(view, id)
    views.set(id, view)
    sourceIds.set(view, id)
  }
  player.setLayout(preset(ids))
  const listeners = new AbortController()
  const link = new PanelLink(player, timeline, wireLog, (element) => sourceIds.get(element), listeners.signal)
  link.setViews(views)
  return { player, timeline, wireLog, log, views, link, listeners }
}

beforeAll(installMotionTokens)

beforeEach(() => {
  document.body.replaceChildren()
})

test('hovering a view highlights its source in both panels', () => {
  const { views, timeline, wireLog } = rig()
  const highlight = vi.spyOn(wireLog, 'highlight')
  views.get('cam-2')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
  expect(highlight).toHaveBeenLastCalledWith('cam-2')
})

test('hovering a lane highlights the view', () => {
  const { views, timeline } = rig()
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-1' } }))
  expect([...views.values()].map((v) => v.highlighted)).toEqual([true, false])
})

test('the source id comes from viewOf, not from the label', () => {
  const { views, timeline } = rig()
  views.get('cam-2')!.label = 'Studio B'
  views.get('cam-2')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
})

test('a hovered view that setViews drops clears the hover, falling back to the selection', () => {
  const { player, views, timeline, link } = rig()
  player.select('cam-1')
  views.get('cam-2')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
  link.setViews(new Map([['cam-1', views.get('cam-1')!]]))
  expect(timeline.highlighted).toBe('cam-1')
})

test('after the signal aborts, no event is linked', () => {
  const { views, timeline, listeners } = rig()
  listeners.abort()
  views.get('cam-2')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-1' } }))
  expect(timeline.highlighted).toBeUndefined()
  expect([...views.values()].map((v) => v.highlighted)).toEqual([false, false])
})

// Moved from app.test.ts, unchanged in substance: the setup is a player with two views and the link

test('selecting a view highlights its source in the timeline; hovering wins while it lasts', () => {
  const { player, timeline } = rig()
  player.select('cam-1')
  expect(timeline.highlighted).toBe('cam-1')
  const second = [...player.querySelectorAll('multiview-view')][1]!
  second.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(timeline.highlighted).toBe('cam-2')
  player.dispatchEvent(new Event('pointerleave'))
  expect(timeline.highlighted).toBe('cam-1')
  player.select(undefined)
  expect(timeline.highlighted).toBeUndefined()
})

test('hovering a lane highlights its source in the timeline, falling back to the selection', () => {
  const { player, timeline } = rig()
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(timeline.highlighted).toBe('cam-2')
  player.select('cam-1')
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: undefined } }))
  expect(timeline.highlighted).toBe('cam-1')
})

test('hovering a view or selecting one highlights its rows in the wire log', () => {
  const { player, wireLog } = rig()
  player.select('cam-1')
  expect(wireLog.selected).toBe('cam-1')
  const spy = vi.spyOn(wireLog, 'highlight')
  const second = [...player.querySelectorAll('multiview-view')][1]!
  second.dispatchEvent(new Event('pointerover', { bubbles: true }))
  expect(spy).toHaveBeenLastCalledWith('cam-2')
  player.dispatchEvent(new Event('pointerleave'))
  expect(spy).toHaveBeenLastCalledWith('cam-1')
  player.select(undefined)
  expect(wireLog.selected).toBeUndefined()
})

test('hovering a log row highlights its view and its lanes, leaving clears them', () => {
  const { player, timeline, wireLog } = rig()
  const views = [...player.querySelectorAll('multiview-view')]
  wireLog.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, true])
  expect(timeline.highlighted).toBe('cam-2')
  wireLog.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: undefined } }))
  expect(views.map((v) => v.highlighted)).toEqual([false, false])
  expect(timeline.highlighted).toBeUndefined()
})

test('hovering a lane highlights its rows in the wire log', () => {
  const { timeline, wireLog } = rig()
  const spy = vi.spyOn(wireLog, 'highlight')
  timeline.dispatchEvent(new CustomEvent('hoversource', { detail: { sourceId: 'cam-2' } }))
  expect(spy).toHaveBeenLastCalledWith('cam-2')
})

test('pausing the wire log pauses the log and the timeline, and resuming resumes both', () => {
  const { timeline, wireLog, log } = rig(['cam-1'])
  wireLog.dispatchEvent(new CustomEvent('pausechange', { detail: { paused: true } }))
  expect(log.paused).toBe(true)
  expect(timeline.paused).toBe(true)
  expect(wireLog.querySelector('button.pause')?.textContent).toBe('resume')
  wireLog.dispatchEvent(new CustomEvent('pausechange', { detail: { paused: false } }))
  expect(log.paused).toBe(false)
  expect(timeline.paused).toBe(false)
})
