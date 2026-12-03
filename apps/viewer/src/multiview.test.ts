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
import { MultiviewController, type ViewLike } from './multiview'
import type { Role } from './role'

class FakeView implements ViewLike {
  readonly index: number
  readonly calls: Role[] = []
  role: Role
  fail = false

  constructor(index: number, role: Role) {
    this.index = index
    this.role = role
  }

  /** As `View.setRole`: the role changes at once, and goes back when the switch fails. */
  async setRole(role: Role): Promise<void> {
    if (role === this.role) return
    const previous = this.role
    this.calls.push(role)
    this.role = role
    await Promise.resolve()
    if (this.fail) {
      this.role = previous
      throw new Error(`view ${this.index} failed`)
    }
  }
}

function setup(): { views: FakeView[]; layouts: number[]; controller: MultiviewController } {
  const views = [0, 1, 2, 3, 4].map((i) => new FakeView(i + 1, i === 0 ? 'main' : 'tile'))
  const layouts: number[] = []
  return { views, layouts, controller: new MultiviewController(views, (main) => layouts.push(main)) }
}

const roles = (views: FakeView[]) => views.map((v) => v.role)

test('setMain promotes the new main and demotes the old one', async () => {
  const { views, layouts, controller } = setup()

  await controller.setMain(3)

  expect(roles(views)).toEqual(['tile', 'tile', 'tile', 'main', 'tile'])
  expect(layouts).toEqual([3])
  expect(controller.mainIndex).toBe(3)
})

test('setMain on the current main is a no-op', async () => {
  const { views, layouts, controller } = setup()

  await controller.setMain(0)

  expect(views.flatMap((v) => v.calls)).toEqual([])
  expect(layouts).toEqual([])
})

test('last setMain wins', async () => {
  const { views, layouts, controller } = setup()

  const first = controller.setMain(1)
  const second = controller.setMain(2)
  await Promise.all([first, second])

  expect(roles(views)).toEqual(['tile', 'tile', 'main', 'tile', 'tile'])
  expect(layouts).toEqual([1, 2])
  expect(views[1]!.calls).toEqual([])
})

test('a failing view does not stop the others', async () => {
  const { views, controller } = setup()
  views[1]!.fail = true

  await expect(controller.setMain(1)).rejects.toThrow('view 2 failed')
  expect(roles(views)).toEqual(['main', 'tile', 'tile', 'tile', 'tile'])

  await controller.setMain(2)
  expect(roles(views)).toEqual(['tile', 'tile', 'main', 'tile', 'tile'])
})

test('setMain rejects an index outside the views', async () => {
  const { controller } = setup()

  await expect(controller.setMain(5)).rejects.toThrow(RangeError)
})

test('setMain retries a view whose promotion failed', async () => {
  const { views, controller } = setup()
  views[1]!.fail = true
  await expect(controller.setMain(1)).rejects.toThrow()

  views[1]!.fail = false
  await controller.setMain(1)

  expect(roles(views)).toEqual(['tile', 'main', 'tile', 'tile', 'tile'])
})

test('a view that failed to leave the main role is demoted by the next swap', async () => {
  const { views, controller } = setup()
  views[0]!.fail = true
  await expect(controller.setMain(1)).rejects.toThrow(AggregateError)
  expect(roles(views)).toEqual(['main', 'main', 'tile', 'tile', 'tile'])

  views[0]!.fail = false
  await controller.setMain(2)

  expect(roles(views)).toEqual(['tile', 'tile', 'main', 'tile', 'tile'])
})
