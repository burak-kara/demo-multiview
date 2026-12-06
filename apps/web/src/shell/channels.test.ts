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
import { CHANNEL_PATTERN, MAX_STREAMS } from '../publish/config'
import { acceptHintOnTab, CHANNEL_HINTS, pickChannelHint } from './channels'

/** The lowest and the highest value `random` can return. */
const FIRST = () => 0
const LAST = () => 1 - Number.EPSILON
/** Six cards plus as many burnt names still leave a free hint. */
const HINTS_PER_STREAM = 2

test('every hint is a valid, distinct channel name, and there are enough for a full page', () => {
  expect(CHANNEL_HINTS.every((hint) => CHANNEL_PATTERN.test(hint))).toBe(true)
  expect(new Set(CHANNEL_HINTS).size).toBe(CHANNEL_HINTS.length)
  expect(CHANNEL_HINTS.length).toBeGreaterThanOrEqual(HINTS_PER_STREAM * MAX_STREAMS)
})

test('pickChannelHint skips taken names', () => {
  const last = CHANNEL_HINTS[CHANNEL_HINTS.length - 1]
  const taken = new Set(CHANNEL_HINTS.slice(0, -1))
  expect(pickChannelHint(taken, FIRST)).toBe(last)
  expect(pickChannelHint(taken, LAST)).toBe(last)
})

test('pickChannelHint picks from every name when all are taken', () => {
  const taken = new Set(CHANNEL_HINTS)
  expect(pickChannelHint(taken, FIRST)).toBe(CHANNEL_HINTS[0])
  expect(pickChannelHint(taken, LAST)).toBe(CHANNEL_HINTS[CHANNEL_HINTS.length - 1])
})

test('pickChannelHint maps random over the free names', () => {
  expect(pickChannelHint(new Set(), FIRST)).toBe('news')
  expect(pickChannelHint(new Set(['news']), FIRST)).toBe('sports')
})

/** A field with the hint `harbor` and the `input` events it sends. */
function hintField(value = ''): { input: HTMLInputElement; inputs: string[] } {
  const input = document.createElement('input')
  input.placeholder = 'harbor'
  input.value = value
  document.body.append(input)
  acceptHintOnTab(input)
  const inputs: string[] = []
  input.addEventListener('input', () => inputs.push(input.value))
  return { input, inputs }
}

const tab = (init: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...init })

test('Tab in the empty field takes the hint and keeps the focus there', () => {
  const { input, inputs } = hintField()
  const event = tab()
  input.dispatchEvent(event)
  expect(input.value).toBe('harbor')
  expect(event.defaultPrevented).toBe(true)
  expect(inputs).toEqual(['harbor'])
  expect(input.selectionStart).toBe('harbor'.length)
})

test('Tab in a field with text moves on as usual', () => {
  const { input, inputs } = hintField('quiz')
  const event = tab()
  input.dispatchEvent(event)
  expect(input.value).toBe('quiz')
  expect(event.defaultPrevented).toBe(false)
  expect(inputs).toEqual([])
})

test('Shift+Tab, Tab with a modifier, IME composition and other keys leave the field alone', () => {
  const { input, inputs } = hintField()
  for (const init of [
    { shiftKey: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { isComposing: true },
    { key: 'Enter' },
  ]) {
    const event = tab(init)
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }
  expect(input.value).toBe('')
  expect(inputs).toEqual([])
})

test('Tab in a field without a placeholder moves on as usual', () => {
  const { input, inputs } = hintField()
  input.placeholder = ''
  const event = tab()
  input.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  expect(inputs).toEqual([])
})
