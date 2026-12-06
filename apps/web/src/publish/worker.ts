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

/// <reference lib="webworker" />
import { MOQtailClient } from 'moqtail/client'
import { streamNamespace } from '../shell/session'
import { StreamBroadcast } from './broadcast'
import { LADDERS } from './config'
import { RenditionEncoder, type EncodedFrame } from './encoder'
import { drawFrame, type PatternSpec } from './pattern'
import type { FromWorker, ToWorker } from './protocol'

/** An encoder skips a tick when more frames than this wait in its queue. */
const MAX_ENCODE_QUEUE = 2
/** Until the publish page picks a kind per stream, every name is a test pattern. */
const LADDER = LADDERS.test
const FRAME_MS = 1000 / LADDER.framerate

interface RenditionPipe {
  canvas: OffscreenCanvas
  ctx: OffscreenCanvasRenderingContext2D
  encoder: RenditionEncoder
}

interface Camera {
  spec: PatternSpec
  broadcast: StreamBroadcast
  pipes: RenditionPipe[]
  /** A key frame tick was skipped: the next encoded tick must be a key frame. */
  keyPending: boolean
}

const post = (message: FromWorker) => self.postMessage(message)

let client: MOQtailClient | undefined
let cameras: Camera[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let frameIndex = 0
let framesEncoded = 0
let droppedFrames = 0
let statsTimer: ReturnType<typeof setInterval> | undefined

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data
  const run = message.type === 'start' ? start(message.relayUrl, message.session, message.names) : stop()
  run.catch((e: unknown) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }))
}

async function start(relayUrl: string, session: string, names: readonly string[]): Promise<void> {
  await stop()
  post({ type: 'status', text: `connecting to ${relayUrl}` })
  client = new MOQtailClient({ url: relayUrl, enableDatagrams: false })
  await client.init()

  for (const [i, name] of names.entries()) {
    const spec = { index: i + 1, name }
    const broadcast = new StreamBroadcast(client, streamNamespace(session, name), name, LADDER)
    await broadcast.start()
    const onFrame = (frame: EncodedFrame) => {
      framesEncoded++
      broadcast.push(frame)
    }
    const onError = (e: Error) => post({ type: 'error', message: `${spec.name}: ${e.message}` })
    const pipes = LADDER.renditions.map((r) => {
      const canvas = new OffscreenCanvas(r.width, r.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no 2d context on OffscreenCanvas')
      return { canvas, ctx, encoder: new RenditionEncoder(r, LADDER, onFrame, onError) }
    })
    cameras.push({ spec, broadcast, pipes, keyPending: false })
  }

  frameIndex = 0
  const startedAt = performance.now()
  // Worker timers are not throttled in a hidden tab; each tick is scheduled against the start time
  const tick = () => {
    encodeTick()
    frameIndex++
    timer = setTimeout(tick, Math.max(0, startedAt + frameIndex * FRAME_MS - performance.now()))
  }
  tick()
  statsTimer = setInterval(() => {
    const encodeQueue = Math.max(0, ...cameras.flatMap((c) => c.pipes.map((p) => p.encoder.queueSize)))
    post({ type: 'stats', framesEncoded, encodeQueue, droppedFrames })
  }, 1000)
  post({ type: 'status', text: `publishing ${names.join(', ')}` })
}

function encodeTick(): void {
  const nowMs = performance.timeOrigin + performance.now()
  const timestampUs = Math.round(nowMs * 1000)
  for (const camera of cameras) {
    // Skip the tick for every rendition of the camera, so the renditions stay aligned. A skipped
    // frame breaks the prediction chain, so the next encoded tick is a key frame.
    if (camera.pipes.some((p) => p.encoder.queueSize > MAX_ENCODE_QUEUE)) {
      droppedFrames++
      camera.keyPending = true
      continue
    }
    for (const pipe of camera.pipes) {
      drawFrame(pipe.ctx, camera.spec, frameIndex, nowMs)
      const frame = new VideoFrame(pipe.canvas, { timestamp: timestampUs, duration: Math.round(FRAME_MS * 1000) })
      pipe.encoder.encode(frame, frameIndex, camera.keyPending)
      frame.close()
    }
    camera.keyPending = false
  }
}

async function stop(): Promise<void> {
  clearTimeout(timer)
  clearInterval(statsTimer)
  for (const camera of cameras) {
    for (const pipe of camera.pipes) pipe.encoder.close()
    await camera.broadcast.stop()
  }
  cameras = []
  if (client) {
    await client.disconnect()
    client = undefined
    post({ type: 'status', text: 'stopped' })
  }
}
