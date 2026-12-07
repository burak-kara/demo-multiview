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

import { describe, expect, test, vi } from 'vitest'
import { CHANNEL_HINTS } from '../shell/channels'
import { MAX_STREAMS } from './config'
import { StreamTable } from './streams'

/** A `random` that always picks the first free hint. */
const FIRST = () => 0

function started(table: StreamTable, channel: string, kind: 'camera' | 'screen' | 'test' = 'test') {
  const card = table.add()!
  table.edit(card.id, { kind, channel })
  expect(table.beginStart(card.id)).toBe(true)
  return card
}

describe('StreamTable', () => {
  test('add stops at six', () => {
    const table = new StreamTable()
    for (let i = 0; i < MAX_STREAMS; i++) expect(table.add()).toBeDefined()
    expect(table.add()).toBeUndefined()
    expect(table.cards).toHaveLength(MAX_STREAMS)
  })

  test('add gives a test draft with an empty channel and increasing ids', () => {
    const table = new StreamTable()
    const a = table.add()!
    expect(a).toMatchObject({ id: 1, kind: 'test', channel: '', state: 'draft' })
    expect(table.add()!.id).toBe(2)
    table.remove(1)
    expect(table.add()!.id).toBe(3)
  })

  test('cancelStart returns a starting card to draft without a message, and ignores other states', () => {
    const table = new StreamTable()
    const card = started(table, 'news')
    const change = vi.fn()
    table.on('change', change)
    table.cancelStart(card.id)
    expect(card).toMatchObject({ state: 'draft', message: undefined })
    expect(table.burnt.has('news')).toBe(false)
    expect(change).toHaveBeenCalledTimes(1)
    table.cancelStart(card.id)
    expect(change).toHaveBeenCalledTimes(1)
  })

  test('start twice sends one start', () => {
    const table = new StreamTable()
    const card = table.add()!
    table.edit(card.id, { channel: 'a' })
    expect(table.beginStart(card.id)).toBe(true)
    expect(table.beginStart(card.id)).toBe(false)
    expect(card.state).toBe('starting')
  })

  test('failed before announce keeps the name', () => {
    const table = new StreamTable()
    const card = started(table, 'a', 'camera')
    table.markFailed(card.id, 'Permission denied', false)
    expect(card.state).toBe('draft')
    expect(card.message).toBe('Permission denied')
    expect(table.burnt.has('a')).toBe(false)
  })

  test('failed after announce burns the name', () => {
    const table = new StreamTable()
    const card = started(table, 'a')
    table.markFailed(card.id, 'Relay refused', true)
    expect(card.state).toBe('stopped')
    expect(card.message).toBe('Relay refused')
    expect(table.burnt.has('a')).toBe(true)
  })

  test('failed while live stops and burns', () => {
    const table = new StreamTable()
    const card = started(table, 'a')
    table.markLive(card.id)
    const onChange = vi.fn()
    table.on('change', onChange)
    table.markFailed(card.id, 'encoder error', false)
    expect(card).toMatchObject({ state: 'stopped', message: 'encoder error' })
    expect(table.burnt.has('a')).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  test('markFailed on a draft or stopped card is ignored', () => {
    const table = new StreamTable()
    const draft = table.add()!
    const stopped = started(table, 'a')
    table.markStopped(stopped.id)
    const onChange = vi.fn()
    table.on('change', onChange)
    table.markFailed(draft.id, 'x', true)
    table.markFailed(stopped.id, 'x', true)
    expect(draft).toMatchObject({ state: 'draft', message: undefined })
    expect(stopped.message).toBeUndefined()
    expect(onChange).not.toHaveBeenCalled()
  })

  test('stopped name cannot start again', () => {
    const table = new StreamTable()
    const first = started(table, 'a')
    table.markLive(first.id)
    table.markStopped(first.id)
    const second = table.add()!
    table.edit(second.id, { channel: 'a' })
    expect(table.channelError(second.id)).toBe('This name was used in this session.')
    expect(table.beginStart(second.id)).toBe(false)
  })

  test('another stream uses this name', () => {
    const table = new StreamTable()
    started(table, 'a')
    const second = table.add()!
    table.edit(second.id, { channel: 'a' })
    expect(table.channelError(second.id)).toBe('Another stream uses this name.')
  })

  test('one camera per page', () => {
    const table = new StreamTable()
    const first = started(table, 'a', 'camera')
    table.markLive(first.id)
    const second = table.add()!
    expect(table.kindBlocked(second.id, 'camera')).toBe('Only one camera stream per page.')
    expect(table.kindBlocked(second.id, 'screen')).toBeUndefined()
    table.markStopped(first.id)
    expect(table.kindBlocked(second.id, 'camera')).toBeUndefined()
  })

  test('one screen share per page', () => {
    const table = new StreamTable()
    started(table, 'a', 'screen')
    const second = table.add()!
    expect(table.kindBlocked(second.id, 'screen')).toBe('Only one screen share per page.')
    expect(table.kindBlocked(second.id, 'test')).toBeUndefined()
    table.edit(second.id, { kind: 'screen', channel: 'b' })
    expect(table.beginStart(second.id)).toBe(false)
  })

  test('connection lost burns starting names', () => {
    const table = new StreamTable()
    const starting = started(table, 'a')
    const live = started(table, 'b')
    table.markLive(live.id)
    const draft = table.add()!
    table.edit(draft.id, { channel: 'c' })
    table.connectionLost()
    expect(starting).toMatchObject({ state: 'stopped', message: 'connection lost' })
    expect(live).toMatchObject({ state: 'stopped', message: 'connection lost' })
    expect(draft.state).toBe('draft')
    expect([...table.burnt].sort()).toEqual(['a', 'b'])
  })

  test('live card cannot be removed or edited', () => {
    const table = new StreamTable()
    const card = started(table, 'a')
    table.markLive(card.id)
    expect(table.remove(card.id)).toBe(false)
    table.edit(card.id, { channel: 'b', kind: 'camera', deviceId: 'x' })
    expect(card).toMatchObject({ channel: 'a', kind: 'test', deviceId: undefined })
    table.markStopped(card.id)
    expect(table.remove(card.id)).toBe(true)
    expect(table.cards).toHaveLength(0)
  })

  test('channel rules', () => {
    const table = new StreamTable()
    const card = table.add()!
    expect(table.channelError(card.id)).toBe('Enter a channel name.')
    const bad = 'Use 1 to 32 characters from a-z, 0-9 and -.'
    table.edit(card.id, { channel: 'News' })
    expect(table.channelError(card.id)).toBe(bad)
    table.edit(card.id, { channel: 'a'.repeat(33) })
    expect(table.channelError(card.id)).toBe(bad)
    table.edit(card.id, { channel: 'news-1' })
    expect(table.channelError(card.id)).toBeUndefined()
  })

  test('change fires once per changing call, not for refused calls', () => {
    const table = new StreamTable()
    const onChange = vi.fn()
    table.on('change', onChange)
    const card = table.add()!
    expect(onChange).toHaveBeenCalledTimes(1)
    table.edit(card.id, { channel: 'a' })
    expect(onChange).toHaveBeenCalledTimes(2)
    table.beginStart(card.id)
    expect(onChange).toHaveBeenCalledTimes(3)
    table.beginStart(card.id)
    table.edit(card.id, { channel: 'b' })
    table.remove(card.id)
    expect(onChange).toHaveBeenCalledTimes(3)
    table.markLive(card.id)
    table.markStopped(card.id)
    expect(onChange).toHaveBeenCalledTimes(5)
    expect(table.remove(card.id)).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(6)
  })

  test('each card gets a different hint', () => {
    const table = new StreamTable(FIRST)
    Array.from({ length: MAX_STREAMS }).forEach(() => table.add())
    const hints = table.cards.map((c) => c.hint)
    expect(new Set(hints).size).toBe(MAX_STREAMS)
    expect(hints.every((hint) => CHANNEL_HINTS.includes(hint))).toBe(true)
  })

  test('a hint is never a burnt name', () => {
    const table = new StreamTable(FIRST)
    const first = started(table, 'news')
    expect(first.hint).toBe('news')
    table.markStopped(first.id)
    expect(table.remove(first.id)).toBe(true)
    expect(table.add()!.hint).toBe('sports')
  })

  test('a card still gets a hint when every hint is burnt', () => {
    const table = new StreamTable(FIRST)
    CHANNEL_HINTS.forEach((name) => {
      const card = started(table, name)
      table.markStopped(card.id)
      table.remove(card.id)
    })
    expect(table.burnt.size).toBe(CHANNEL_HINTS.length)
    expect(table.add()!.hint).toBe(CHANNEL_HINTS[0])
  })

  test('a hint stays with its card', () => {
    const table = new StreamTable(FIRST)
    const card = table.add()!
    const hint = card.hint
    expect(hint).toBe(CHANNEL_HINTS[0])
    table.edit(card.id, { channel: 'quiz' })
    table.add()
    table.add()
    expect(table.cards[0]!.hint).toBe(hint)
  })

  test('a draft gets a new hint when its hint becomes taken', () => {
    const table = new StreamTable(FIRST)
    const [first, , third] = [table.add()!, table.add()!, table.add()!]
    const name = third.hint
    const seen: string[] = []
    table.on('change', () => seen.push(third.hint))
    table.edit(first.id, { channel: name })
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toBe(name)
    expect(third.hint).not.toBe(name)
    expect(table.beginStart(first.id)).toBe(true)
    table.markLive(first.id)
    table.markStopped(first.id)
    const drafts = table.cards.filter((card) => card.state === 'draft')
    drafts.forEach((draft) => {
      expect(table.burnt.has(draft.hint)).toBe(false)
      expect(table.cards.some((other) => other.id !== draft.id && other.channel === draft.hint)).toBe(false)
    })
  })

  test('a card back in draft gets a new hint when its hint is taken', () => {
    const table = new StreamTable(FIRST)
    const card = started(table, 'quiz')
    const other = table.add()!
    table.edit(other.id, { channel: card.hint })
    table.markFailed(card.id, 'Permission denied', false)
    expect(card.state).toBe('draft')
    expect(card.hint).not.toBe(other.channel)
  })

  test('a draft keeps its hint when every hint is taken', () => {
    let calls = 0
    const table = new StreamTable(() => (calls++ % CHANNEL_HINTS.length) / CHANNEL_HINTS.length)
    CHANNEL_HINTS.forEach((name) => {
      const card = started(table, name)
      table.markStopped(card.id)
      table.remove(card.id)
    })
    const draft = table.add()!
    const hint = draft.hint
    table.edit(draft.id, { kind: 'camera' })
    table.edit(draft.id, { channel: 'quiz' })
    expect(draft.hint).toBe(hint)
  })

  test('a draft keeps its hint when its own channel equals it', () => {
    const table = new StreamTable(FIRST)
    const card = table.add()!
    const hint = card.hint
    table.edit(card.id, { channel: hint })
    expect(card.hint).toBe(hint)
  })

  test('a live or stopped card keeps its hint', () => {
    const table = new StreamTable(FIRST)
    const live = started(table, 'quiz')
    table.markLive(live.id)
    const stopped = started(table, 'talk')
    table.markStopped(stopped.id)
    const [liveHint, stoppedHint] = [live.hint, stopped.hint]
    const draft = table.add()!
    table.edit(draft.id, { channel: liveHint })
    table.edit(draft.id, { channel: stoppedHint })
    table.connectionLost()
    expect(live.hint).toBe(liveHint)
    expect(stopped.hint).toBe(stoppedHint)
  })
})
