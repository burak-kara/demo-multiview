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

import type { MOQtailPlayer } from 'moqtail/player'
import { expect, test } from 'vitest'
import { cameraTuple, FakeClient } from './testing'
import { View } from './view'

/** A media source that fails its next switch on request. */
class FakeSource {
  selected: string[] = ['high', 'low']
  failNext = false

  getRenditions() {
    return [{ id: 'low', active: true, selected: this.selected.includes('low') }]
  }

  async selectRenditions(ids: string[]): Promise<void> {
    await Promise.resolve()
    if (this.failNext) {
      this.failNext = false
      throw new Error('switch failed')
    }
    this.selected = ids
  }
}

function fakePlayer(source: FakeSource, client: FakeClient): MOQtailPlayer {
  const player = {
    mediaSources: [source],
    on(event: string, listener: (value: unknown) => void) {
      if (event === 'client') listener(client)
    },
    source: () => ({ sink: () => undefined }),
    start: () => Promise.resolve(),
    destroy: () => Promise.resolve(),
  }
  return player as unknown as MOQtailPlayer
}

test('setRole restores the role, priority and rendition when the switch fails', async () => {
  const source = new FakeSource()
  const client = new FakeClient()
  const view = new View(1, 'moqt://127.0.0.1:4433', document.body, () => fakePlayer(source, client))
  await view.start()
  client.subscribe(4n, 'low', cameraTuple(1))
  client.accept(4n)
  expect(source.selected).toEqual(['low'])

  source.failNext = true
  await expect(view.setRole('main')).rejects.toThrow('switch failed')

  expect(view.role).toBe('tile')
  expect(source.selected).toEqual(['low'])
  expect(client.updates.map((u) => u.priority)).toEqual([192, 64, 192])
})

test('setRole after a failed switch tries again', async () => {
  const source = new FakeSource()
  const view = new View(1, 'moqt://127.0.0.1:4433', document.body, () => fakePlayer(source, new FakeClient()))
  await view.start()
  source.failNext = true
  await expect(view.setRole('main')).rejects.toThrow()

  await view.setRole('main')

  expect(view.role).toBe('main')
  expect(source.selected).toEqual(['high'])
})
