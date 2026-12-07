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

import type { Track } from 'moqtail/client'
import type { FullTrackName, Tuple } from 'moqtail/model'
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'
import type { ConnectionClient } from './connection'
import type { PipelineSpec } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'
import { Publisher, START_DEADLINE_MS } from './publisher'

/** A namespace as the page writes it: `multiview/<session>/<channel>`, with no leading slash. */
const pathOf = (namespace: Tuple): string => namespace.fields.map((field) => field.toUtf8()).join('/')

/** A reply that the test sends: `path` is the namespace of the request it answers. */
interface Pending {
  path: string
  answer: () => void
}

/**
 * A stand-in client whose relay answers only when the test says: `init()` waits until the test
 * calls `connect()`, and PUBLISH_NAMESPACE and PUBLISH wait for `answerNext` or `answerAll`.
 * Like `MOQtailClient`, `disconnect()` emits `sessionterminated` once.
 */
class FakeClient {
  readonly #listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  #pending: Pending[] = []
  #ended = false
  connect!: () => void
  readonly trackSources = new Map<string, { trackAlias: bigint }>()
  readonly disconnect = vi.fn(() => {
    if (!this.#ended) {
      this.#ended = true
      this.emit('sessionterminated', 'disconnect')
    }
    return Promise.resolve()
  })
  readonly publishNamespace = vi.fn((namespace: Tuple) => this.#reply(namespace, {}))
  readonly publish = vi.fn((name: FullTrackName) => this.#reply(name.namespace, { requestId: 1n }))
  readonly publishDone = vi.fn(() => Promise.resolve())
  readonly unpublishNamespace = vi.fn<(namespace: Tuple) => Promise<void>>(() => Promise.resolve())
  readonly addOrUpdateTrack = vi.fn((track: Track) => {
    const name = track.fullTrackName.toString()
    this.trackSources.set(name, { trackAlias: BigInt(this.trackSources.size) })
  })
  readonly removeTrack = vi.fn()

  init(): Promise<void> {
    return new Promise((resolve) => (this.connect = resolve))
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener])
  }

  emit(event: string, ...args: unknown[]): void {
    this.#listeners.get(event)?.forEach((listener) => listener(...args))
  }

  /** Answers the oldest request for namespace `path`. */
  async answerNext(path: string): Promise<void> {
    await vi.advanceTimersByTimeAsync(0)
    const index = this.#pending.findIndex((p) => p.path === path)
    if (index < 0) throw new Error(`no request pending for ${path}`)
    this.#pending.splice(index, 1)[0]!.answer()
    await vi.advanceTimersByTimeAsync(0)
  }

  /** Answers every request for namespace `path`, and the requests those answers lead to. */
  async answerAll(path: string): Promise<void> {
    for (;;) {
      await vi.advanceTimersByTimeAsync(0)
      const pending = this.#pending.filter((p) => p.path === path)
      if (pending.length === 0) return
      this.#pending = this.#pending.filter((p) => p.path !== path)
      pending.forEach((p) => p.answer())
    }
  }

  /** The namespaces withdrawn with UNPUBLISH_NAMESPACE. */
  withdrawn(): string[] {
    return this.unpublishNamespace.mock.calls.map(([namespace]) => pathOf(namespace))
  }

  #reply<T>(namespace: Tuple, value: T): Promise<T> {
    return new Promise((resolve) => this.#pending.push({ path: pathOf(namespace), answer: () => resolve(value) }))
  }
}

/** A stand-in pipeline: it records its calls and keeps the `onFailed` it was given. */
interface FakePipeline {
  spec: PipelineSpec
  onFailed: (message: string) => void
  start: Mock<() => void>
  stop: Mock<() => Promise<void>>
  abandon: Mock<() => void>
}

const START: Extract<ToWorker, { type: 'start' }> = {
  type: 'start',
  id: 1,
  relayUrl: 'moqt://127.0.0.1:4433',
  namespace: 'multiview/3f9a1c02/news',
  label: 'news',
  kind: 'test',
}

const OTHER: Extract<ToWorker, { type: 'start' }> = {
  ...START,
  id: 2,
  namespace: 'multiview/3f9a1c02/quiz',
  label: 'quiz',
}

const TIMEOUT: FromWorker = {
  type: 'failed',
  id: 1,
  message: 'The relay did not answer within 10 s.',
  announced: true,
}

/** The deadline of a start that sent no PUBLISH_NAMESPACE. */
const NOT_ANNOUNCED: FromWorker = { ...TIMEOUT, announced: false }

function rig() {
  const made: FakeClient[] = []
  const posted: FromWorker[] = []
  const pipelines: FakePipeline[] = []
  const publisher = new Publisher({
    connect: () => {
      const client = new FakeClient()
      made.push(client)
      return client as unknown as ConnectionClient
    },
    post: (message) => posted.push(message),
    createPipeline: (spec, _broadcast, onFailed) => {
      const pipeline: FakePipeline = {
        spec,
        onFailed,
        start: vi.fn<() => void>(),
        stop: vi.fn(() => Promise.resolve()),
        abandon: vi.fn<() => void>(),
      }
      pipelines.push(pipeline)
      return pipeline
    },
  })
  return { publisher, made, posted, pipelines }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('a start that gets no setup in 10 s fails and closes the connection', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS - 1)
  expect(posted).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(posted).toEqual([NOT_ANNOUNCED])
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
})

test('a start whose announce gets no answer in 10 s fails with announced true: PUBLISH_NAMESPACE was sent', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  made[0]?.connect()
  await vi.advanceTimersByTimeAsync(0)
  expect(made[0]?.publishNamespace).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([TIMEOUT])
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
})

test('a late setup after the deadline is ignored', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  made[0]?.connect()
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([NOT_ANNOUNCED])
  expect(made[0]?.publishNamespace).not.toHaveBeenCalled()
  expect(made[0]?.disconnect).toHaveBeenCalledTimes(1)
  // A new start of the same id is a fresh attempt on a new connection, with its own deadline
  publisher.handle(START)
  expect(made[1]).toBeInstanceOf(FakeClient)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([NOT_ANNOUNCED, NOT_ANNOUNCED])
})

test('a namespace announced after the deadline is withdrawn while another stream holds the connection', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(OTHER)
  made[0]!.connect()
  await made[0]!.answerAll(OTHER.namespace)
  expect(posted).toEqual([{ type: 'live', id: 2 }])

  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toContainEqual(TIMEOUT)
  // The relay answers late: the aborted start withdraws what it announced
  await made[0]!.answerNext(START.namespace)
  expect(made[0]!.withdrawn()).toEqual([START.namespace])
  expect(made[0]!.disconnect).not.toHaveBeenCalled()
  expect(posted).toEqual([{ type: 'live', id: 2 }, TIMEOUT])
})

test('a stop during the start withdraws once and posts stopped', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  made[0]!.connect()
  await made[0]!.answerNext(START.namespace)
  expect(made[0]!.publish).toHaveBeenCalledTimes(1)
  publisher.handle({ type: 'stop', id: 1 })
  await made[0]!.answerAll(START.namespace)
  expect(posted).toEqual([{ type: 'stopped', id: 1 }])
  expect(made[0]!.withdrawn()).toEqual([START.namespace])
  expect(made[0]!.disconnect).toHaveBeenCalledTimes(1)
})

test('a live failure posts failed once and withdraws once', async () => {
  const { publisher, made, posted, pipelines } = rig()
  publisher.handle(START)
  made[0]!.connect()
  await made[0]!.answerAll(START.namespace)
  expect(posted).toEqual([{ type: 'live', id: 1 }])
  expect(pipelines[0]!.start).toHaveBeenCalledTimes(1)

  pipelines[0]!.onFailed('encoder 720p: boom')
  pipelines[0]!.onFailed('encoder 360p: boom')
  publisher.handle({ type: 'stop', id: 1 })
  await vi.advanceTimersByTimeAsync(0)
  expect(posted).toEqual([
    { type: 'live', id: 1 },
    { type: 'failed', id: 1, message: 'encoder 720p: boom', announced: true },
  ])
  expect(pipelines[0]!.stop).toHaveBeenCalledTimes(1)
  // The hold is released once the withdrawal has settled: the last one closes the connection
  expect(made[0]!.disconnect).toHaveBeenCalledTimes(1)
})

test('a lost connection abandons live streams and posts only connection-lost', async () => {
  const { publisher, made, posted, pipelines } = rig()
  publisher.handle(START)
  made[0]!.connect()
  await made[0]!.answerAll(START.namespace)
  publisher.handle(OTHER)
  await vi.advanceTimersByTimeAsync(0)
  expect(made[0]!.publishNamespace).toHaveBeenCalledTimes(2)

  made[0]!.emit('sessionterminated', 'reset')
  // A dropped start posts nothing: not on its deadline, and not when it settles later
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  await made[0]!.answerAll(OTHER.namespace)
  expect(pipelines[0]!.abandon).toHaveBeenCalledTimes(1)
  expect(pipelines[0]!.stop).not.toHaveBeenCalled()
  expect(posted).toEqual([
    { type: 'live', id: 1 },
    { type: 'connection-lost', message: 'the session ended: reset' },
  ])
})

test('a connection lost during a start sends nothing on the dead session when the start settles', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  made[0]!.connect()
  // PUBLISH_NAMESPACE is answered; the PUBLISH of the catalog track waits
  await made[0]!.answerNext(START.namespace)
  expect(made[0]!.publish).toHaveBeenCalledTimes(1)

  made[0]!.emit('sessionterminated', 'reset')
  await made[0]!.answerAll(START.namespace)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(made[0]!.removeTrack).not.toHaveBeenCalled()
  expect(made[0]!.publishDone).not.toHaveBeenCalled()
  expect(made[0]!.unpublishNamespace).not.toHaveBeenCalled()
  expect(posted).toEqual([{ type: 'connection-lost', message: 'the session ended: reset' }])
})

test('a failed stream that is still withdrawing does not drop the hold of a new start with its id', async () => {
  const { publisher, made, posted, pipelines } = rig()
  publisher.handle(START)
  made[0]!.connect()
  await made[0]!.answerAll(START.namespace)
  const withdrawal = Promise.withResolvers<undefined>()
  pipelines[0]!.stop.mockReturnValueOnce(withdrawal.promise)
  pipelines[0]!.onFailed('encoder 720p: boom')

  // The card starts again on the same connection while the failed stream is still withdrawing
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(0)
  expect(made).toHaveLength(1)
  withdrawal.resolve(undefined)
  await made[0]!.answerAll(START.namespace)
  expect(made[0]!.disconnect).not.toHaveBeenCalled()
  expect(posted.at(-1)).toEqual({ type: 'live', id: 1 })
})

test('a stop while the relay does not set up the connection posts cancelled at once, not failed', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  await vi.advanceTimersByTimeAsync(0)
  publisher.handle({ type: 'stop', id: 1 })
  await vi.advanceTimersByTimeAsync(0)
  // Nothing was announced: the card may keep its name
  expect(posted).toEqual([{ type: 'cancelled', id: 1 }])
  expect(made[0]!.publishNamespace).not.toHaveBeenCalled()
  expect(made[0]!.disconnect).toHaveBeenCalledTimes(1)
  // The deadline timer was cleared
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([{ type: 'cancelled', id: 1 }])
})

test('a stop while the relay does not answer the announce posts stopped at once and withdraws', async () => {
  const { publisher, made, posted } = rig()
  publisher.handle(START)
  made[0]!.connect()
  await vi.advanceTimersByTimeAsync(0)
  expect(made[0]!.publishNamespace).toHaveBeenCalledTimes(1)
  publisher.handle({ type: 'stop', id: 1 })
  await vi.advanceTimersByTimeAsync(0)
  expect(posted).toEqual([{ type: 'stopped', id: 1 }])
  expect(made[0]!.withdrawn()).toEqual([START.namespace])
  expect(made[0]!.disconnect).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(START_DEADLINE_MS)
  expect(posted).toEqual([{ type: 'stopped', id: 1 }])
})
