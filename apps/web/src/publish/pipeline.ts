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

import { logger } from 'moqtail/util'
import type { StreamBroadcast } from './broadcast'
import { LADDERS, type Ladder, type Rendition, type SourceKind } from './config'
import { RenditionEncoder, type EncodedFrame } from './encoder'
import { FIT, fitRect } from './fit'
import { drawFrame } from './pattern'
import type { FromWorker } from './protocol'

const LOG = 'publisher/pipeline'
/** A tick is skipped when more frames than this wait in any rung's encoder queue. */
const MAX_ENCODE_QUEUE = 2
const STATS_INTERVAL_MS = 1000

type StatsMessage = Extract<FromWorker, { type: 'stats' }>

/** One stream as the worker starts it; `frames` carries camera or screen frames, else it draws the test pattern. */
export interface PipelineSpec {
  id: number
  label: string
  index: number
  kind: SourceKind
  frames?: ReadableStream<VideoFrame>
}

/** One rendition: its canvas, at the rendition's size, and its encoder. */
interface Rung {
  canvas: OffscreenCanvas
  ctx: OffscreenCanvasRenderingContext2D
  encoder: RenditionEncoder
}

/**
 * Captures, scales and encodes one stream into its broadcast, on its own tick at its ladder's
 * frame rate. Each tick draws the same picture on every rung, so the renditions stay aligned.
 * A camera or screen stream holds the newest frame and draws it on every tick.
 */
export class StreamPipeline {
  readonly #spec: PipelineSpec
  readonly #broadcast: StreamBroadcast
  readonly #post: (m: StatsMessage) => void
  readonly #onFailed: (message: string) => void
  readonly #ladder: Ladder
  readonly #rungs: Rung[]
  #reader: ReadableStreamDefaultReader<VideoFrame> | undefined
  /** The newest camera or screen frame; it is closed when a newer one replaces it. */
  #latest: VideoFrame | undefined
  #tickTimer: ReturnType<typeof setTimeout> | undefined
  #statsTimer: ReturnType<typeof setInterval> | undefined
  /** Counts encoded and dropped ticks; it numbers the frames, so it places them in groups. */
  #frameIndex = 0
  /** A tick was dropped: the next encoded tick must be a key frame. */
  #keyPending = false
  #encodedSinceStats = 0
  #dropped = 0
  #halted = false
  #stopping: Promise<void> | undefined

  /** `post` sends the stats; `onFailed` hears of a failure while live, once, after capture and encoding stopped. */
  constructor(
    spec: PipelineSpec,
    broadcast: StreamBroadcast,
    post: (m: StatsMessage) => void,
    onFailed: (message: string) => void,
  ) {
    this.#spec = spec
    this.#broadcast = broadcast
    this.#post = post
    this.#onFailed = onFailed
    this.#ladder = LADDERS[spec.kind]
    this.#rungs = []
    try {
      for (const rendition of this.#ladder.renditions) this.#rungs.push(this.#rung(rendition))
    } catch (e) {
      for (const rung of this.#rungs) rung.encoder.close()
      throw e
    }
  }

  /** Starts reading frames, the tick and the stats. */
  start(): void {
    if (this.#spec.frames) {
      this.#reader = this.#spec.frames.getReader()
      void this.#read(this.#reader)
    }
    const frameMs = 1000 / this.#ladder.framerate
    const startedAt = performance.now()
    let ticks = 0
    // Worker timers are not throttled in a hidden tab; each tick is scheduled against the start
    // time, so late ticks do not add up to drift
    const tick = () => {
      this.#tick(frameMs)
      ticks++
      if (!this.#halted)
        this.#tickTimer = setTimeout(tick, Math.max(0, startedAt + ticks * frameMs - performance.now()))
    }
    tick()
    this.#statsTimer = setInterval(() => this.#postStats(), STATS_INTERVAL_MS)
  }

  /** Stops capture and encoding, then ends the broadcast's publications and withdraws its namespace. */
  stop(): Promise<void> {
    this.#stopping ??= (async () => {
      this.#halt()
      await this.#broadcast.stop()
    })()
    return this.#stopping
  }

  /** Stops capture and encoding without a message to the relay: the session is gone. */
  abandon(): void {
    this.#halt()
    this.#broadcast.abandon()
  }

  #rung(rendition: Rendition): Rung {
    const canvas = new OffscreenCanvas(rendition.width, rendition.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d context on OffscreenCanvas')
    const onFrame = (frame: EncodedFrame) => this.#broadcast.push(frame)
    const onError = (e: Error) => this.#fail(`encoder ${rendition.name}: ${e.message}`)
    return { canvas, ctx, encoder: new RenditionEncoder(rendition, this.#ladder, onFrame, onError) }
  }

  async #read(reader: ReadableStreamDefaultReader<VideoFrame>): Promise<void> {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        if (this.#halted) {
          value.close()
          return
        }
        this.#latest?.close()
        this.#latest = value
      }
    } catch (e) {
      this.#fail(`frames: ${describe(e)}`)
    }
  }

  #tick(frameMs: number): void {
    try {
      const source = this.#latest
      // No camera or screen frame yet: nothing to encode, and nothing dropped
      if (this.#spec.frames && !source) return
      // Skip the tick on every rung, so the renditions stay aligned. A skipped frame breaks the
      // prediction chain, so the next encoded tick is a key frame.
      if (this.#rungs.some((r) => r.encoder.queueSize > MAX_ENCODE_QUEUE)) {
        this.#dropped++
        this.#keyPending = true
        this.#frameIndex++
        return
      }
      const nowMs = performance.timeOrigin + performance.now()
      const timestamp = Math.round(nowMs * 1000)
      const duration = Math.round(frameMs * 1000)
      for (const rung of this.#rungs) {
        if (source) this.#drawSource(rung, source)
        else drawFrame(rung.ctx, { index: this.#spec.index, name: this.#spec.label }, this.#frameIndex, nowMs)
        const frame = new VideoFrame(rung.canvas, { timestamp, duration })
        try {
          rung.encoder.encode(frame, this.#frameIndex, this.#keyPending)
        } finally {
          frame.close()
        }
      }
      this.#keyPending = false
      this.#frameIndex++
      this.#encodedSinceStats++
    } catch (e) {
      this.#fail(`tick: ${describe(e)}`)
    }
  }

  #drawSource({ canvas, ctx }: Rung, frame: VideoFrame): void {
    const mode = FIT[this.#spec.kind]
    const r = fitRect(frame.displayWidth, frame.displayHeight, canvas.width, canvas.height, mode)
    if (mode === 'contain') {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(frame, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh)
  }

  #postStats(): void {
    const queue = Math.max(...this.#rungs.map((r) => r.encoder.queueSize))
    this.#post({ type: 'stats', id: this.#spec.id, fps: this.#encodedSinceStats, dropped: this.#dropped, queue })
    this.#encodedSinceStats = 0
  }

  /** A failure while live: stops capture and encoding, and reports it; the owner withdraws the stream. */
  #fail(message: string): void {
    if (this.#halted) return
    logger.error(LOG, this.#spec.label, message)
    this.#halt()
    this.#onFailed(message)
  }

  /** Stops the tick and the stats, releases the frames (a held frame stalls capture) and closes the encoders. */
  #halt(): void {
    if (this.#halted) return
    this.#halted = true
    clearTimeout(this.#tickTimer)
    clearInterval(this.#statsTimer)
    ;(this.#reader ?? this.#spec.frames)
      ?.cancel()
      .catch((e: unknown) => logger.warn(LOG, this.#spec.label, 'frames cancel:', e))
    this.#latest?.close()
    this.#latest = undefined
    for (const rung of this.#rungs) rung.encoder.close()
  }
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
