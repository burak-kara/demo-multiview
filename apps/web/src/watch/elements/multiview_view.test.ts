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

import { expect, test } from 'vitest'
import { MultiviewView } from './multiview_view'

function connected(): MultiviewView {
  const view = document.createElement('multiview-view')
  document.body.append(view)
  return view
}

test('multiview-view is defined once and holds a canvas before it is connected', () => {
  const view = document.createElement('multiview-view')
  expect(view).toBeInstanceOf(MultiviewView)
  const canvas = view.canvas

  document.body.append(view)
  document.body.append(view)

  expect(view.canvas).toBe(canvas)
  expect(view.querySelectorAll('canvas')).toHaveLength(1)
  expect(view.querySelector('.resize-handle svg.icon')).not.toBeNull()
})

test('the label names the remove button', () => {
  const view = connected()
  view.label = 'cam-2'

  expect(view.querySelector('.label')?.textContent).toBe('cam-2')
  expect(view.querySelector('.label')?.getAttribute('title')).toBe('cam-2')
  expect(view.querySelector('.remove')?.getAttribute('aria-label')).toBe('Remove cam-2')
})

test('the label, badge and remove button share one top row in that order', () => {
  const view = connected()

  const top = view.querySelector(':scope > .top')
  expect(top).not.toBeNull()
  expect([...(top?.children ?? [])].map((child) => child.className)).toEqual(['label', 'badge', 'remove'])
  // The status and the canvas stay direct children of the view
  expect(view.querySelector(':scope > .status')).not.toBeNull()
  expect(view.querySelector(':scope > canvas')).not.toBeNull()
})

test('the remove button dispatches viewremoverequest on the view', () => {
  const view = connected()
  let requests = 0
  view.addEventListener('viewremoverequest', () => (requests += 1))

  view.querySelector<HTMLButtonElement>('.remove')?.click()

  expect(requests).toBe(1)
})

test('an unknown state attribute is ignored', () => {
  const view = connected()
  view.state = 'playing'
  view.setAttribute('state', 'bogus')

  expect(view.state).toBe('loading')
  view.removeAttribute('state')
  expect(view.state).toBe('loading')
})

test('state, message, badge, selected and highlighted show on the element', () => {
  const view = connected()
  view.state = 'error'
  view.message = 'relay gone'
  view.badge = '720p · 64'
  view.selected = true
  view.highlighted = true

  expect(view.getAttribute('state')).toBe('error')
  expect(view.querySelector('.status')?.textContent).toBe('relay gone')
  // The status can end with an ellipsis on a small view: the title keeps the whole text
  expect(view.querySelector('.status')?.getAttribute('title')).toBe('relay gone')
  expect(view.querySelector('.badge')?.textContent).toBe('720p · 64')
  expect(view.hasAttribute('selected')).toBe(true)
  expect(view.hasAttribute('highlighted')).toBe(true)

  view.selected = false
  expect(view.selected).toBe(false)
})
