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
import type { StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import { StreamPipeline } from './pipeline'

vi.mock('./pattern', () => ({ drawFrame: vi.fn() }))

type Init = { output: (chunk: unknown, meta?: unknown) => void; error: (e: unknown) => void }

class FakeVideoEncoder {
  static instances: FakeVideoEncoder[] = []
  state = 'configured'
  encodeQueueSize = 0
  readonly encodes: { timestamp: number; options: VideoEncoderEncodeOptions }[] = []
  constructor(readonly init: Init) {
    FakeVideoEncoder.instances.push(this)
  }
  configure(): void {}
  encode(frame: { timestamp: number }, options: VideoEncoderEncodeOptions): void {
    this.encodes.push({ timestamp: frame.timestamp, options })
  }
  close(): void {
    this.state = 'closed'
  }
}

class FakeVideoFrame {
  constructor(
    _source: unknown,
    readonly init: { timestamp: number },
  ) {}
  get timestamp(): number {
    return this.init.timestamp
  }
  close(): void {}
}

class FakeOffscreenCanvas {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  getContext(): object {
    return {}
  }
}

const RUNGS = LADDERS.test.renditions.length
const TICK_MS = 1000 / LADDERS.test.framerate

function setup() {
  const broadcast = { push: vi.fn(), stop: vi.fn(() => Promise.resolve()), abandon: vi.fn() }
  const post = vi.fn()
  const onFailed = vi.fn()
  const pipeline = new StreamPipeline(
    { id: 7, label: 'Test 1', index: 1, kind: 'test' },
    broadcast as unknown as StreamBroadcast,
    post,
    onFailed,
  )
  return { pipeline, broadcast, post, onFailed, encoders: FakeVideoEncoder.instances }
}

beforeEach(() => {
  FakeVideoEncoder.instances = []
  vi.useFakeTimers()
  vi.stubGlobal('VideoEncoder', FakeVideoEncoder)
  vi.stubGlobal('VideoFrame', FakeVideoFrame)
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a full encoder queue drops the tick on every rung and forces a key frame next', () => {
  const { pipeline, post, encoders } = setup()
  expect(encoders).toHaveLength(RUNGS)
  encoders[1]!.encodeQueueSize = 3
  pipeline.start()
  expect(encoders.every((e) => e.encodes.length === 0)).toBe(true)

  encoders[1]!.encodeQueueSize = 0
  vi.advanceTimersByTime(TICK_MS)
  for (const e of encoders) {
    expect(e.encodes).toHaveLength(1)
    expect(e.encodes[0]?.options).toEqual({ keyFrame: true })
  }

  vi.advanceTimersByTime(1000)
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'stats', id: 7, dropped: 1 }))
  pipeline.abandon()
})

test('the key frame after a drop carries frame index 1', () => {
  const { pipeline, broadcast, encoders } = setup()
  encoders[0]!.encodeQueueSize = 3
  pipeline.start()
  encoders[0]!.encodeQueueSize = 0
  vi.advanceTimersByTime(TICK_MS)
  const e = encoders[0]!
  e.init.output({ type: 'key', timestamp: e.encodes[0]!.timestamp, byteLength: 1, copyTo: () => {} })
  expect(broadcast.push).toHaveBeenCalledWith(expect.objectContaining({ frameIndex: 1, key: true }))
  pipeline.abandon()
})

test('stop halts the ticks, closes the encoders and stops the broadcast once', async () => {
  const { pipeline, broadcast, encoders } = setup()
  pipeline.start()
  const encodedBefore = encoders[0]!.encodes.length
  await Promise.all([pipeline.stop(), pipeline.stop()])
  vi.advanceTimersByTime(5000)
  expect(broadcast.stop).toHaveBeenCalledTimes(1)
  expect(encoders.every((e) => e.state === 'closed')).toBe(true)
  expect(encoders[0]!.encodes).toHaveLength(encodedBefore)
})

test('an encoder error calls onFailed once and halts', () => {
  const { pipeline, onFailed, encoders } = setup()
  pipeline.start()
  encoders[0]!.init.error(new Error('boom'))
  encoders[1]!.init.error(new Error('again'))
  expect(onFailed).toHaveBeenCalledTimes(1)
  expect(onFailed).toHaveBeenCalledWith('encoder high: boom')
  expect(encoders.every((e) => e.state === 'closed')).toBe(true)
  const encoded = encoders[0]!.encodes.length
  vi.advanceTimersByTime(5000)
  expect(encoders[0]!.encodes).toHaveLength(encoded)
})
