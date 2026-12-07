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

import { afterEach, expect, test, vi } from 'vitest'
import { type Ladder, type Rendition } from './config'
import { RenditionEncoder, type EncodedFrame } from './encoder'

const RENDITION: Rendition = { name: 'high', width: 1280, height: 720, bitrate: 1_000_000 }
const LADDER: Ladder = { framerate: 30, gopFrames: 60, renditions: [RENDITION] }

type Init = { output: (chunk: unknown, meta?: unknown) => void; error: (e: unknown) => void }
let init: Init

class FakeVideoEncoder {
  state = 'configured'
  encodeQueueSize = 0
  constructor(i: Init) {
    init = i
  }
  configure(): void {}
  encode(): void {}
  close(): void {
    this.state = 'closed'
  }
}

function chunk(timestamp: number) {
  return { type: 'delta', timestamp, byteLength: 1, copyTo: (d: Uint8Array) => void (d[0] = 7) }
}

function setup() {
  vi.stubGlobal('VideoEncoder', FakeVideoEncoder)
  const frames: EncodedFrame[] = []
  const onError = vi.fn()
  const encoder = new RenditionEncoder(RENDITION, LADDER, (f) => frames.push(f), onError)
  const frame = (timestamp: number) => ({ timestamp }) as VideoFrame
  return { encoder, frames, onError, frame }
}

afterEach(() => vi.unstubAllGlobals())

test('pairs each chunk with its frame when the encoder emits none for one frame', () => {
  const { encoder, frames, frame } = setup()
  encoder.encode(frame(0), 0)
  encoder.encode(frame(33333), 1)
  encoder.encode(frame(66666), 2)
  init.output(chunk(0))
  init.output(chunk(66666))
  expect(frames.map((f) => f.frameIndex)).toEqual([0, 2])
})

test('reports an error for a chunk of an unknown timestamp', () => {
  const { encoder, frames, onError, frame } = setup()
  encoder.encode(frame(0), 0)
  init.output(chunk(12345))
  expect(onError).toHaveBeenCalledTimes(1)
  expect(onError.mock.calls[0]?.[0]).toEqual(new Error('encoder output for an unknown frame: 12345'))
  expect(frames).toHaveLength(0)
})

test('a chunk forgets the frames encoded before its own: the encoder dropped them', () => {
  const { encoder, frames, onError, frame } = setup()
  encoder.encode(frame(0), 0)
  encoder.encode(frame(33333), 1)
  encoder.encode(frame(66666), 2)
  init.output(chunk(66666))
  expect(frames.map((f) => f.frameIndex)).toEqual([2])
  init.output(chunk(0))
  init.output(chunk(33333))
  expect(onError.mock.calls).toEqual([
    [new Error('encoder output for an unknown frame: 0')],
    [new Error('encoder output for an unknown frame: 33333')],
  ])
  expect(frames).toHaveLength(1)
})

test('close forgets the frames still in the encoder', () => {
  const { encoder, frames, onError, frame } = setup()
  encoder.encode(frame(0), 0)
  encoder.close()
  init.output(chunk(0))
  expect(onError).toHaveBeenCalledWith(new Error('encoder output for an unknown frame: 0'))
  expect(frames).toHaveLength(0)
})
