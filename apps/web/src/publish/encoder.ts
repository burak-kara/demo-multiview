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

import { CODEC, ENCODER_ACCELERATION, type Ladder, type Rendition } from './config'

/** One encoded frame of one rendition, ready to become a MOQT object. */
export interface EncodedFrame {
  rendition: Rendition['name']
  frameIndex: number
  key: boolean
  timestampUs: number
  data: Uint8Array
  /** The decoder description (avcC) in force for this frame; set on key frames. */
  description?: Uint8Array
}

/** Encodes one rendition with WebCodecs: a key frame on every GoP boundary or on request. */
export class RenditionEncoder {
  readonly #encoder: VideoEncoder
  readonly #gopFrames: number
  /**
   * Frame index by timestamp (unique within one encoder), in encode order. The encoder may drop a
   * frame, so a chunk also forgets the frames encoded before its own. That holds only while chunks
   * come out in input order: true for `CODEC` (H.264 Baseline, no B-frames) with
   * `latencyMode: 'realtime'`.
   */
  readonly #pending = new Map<number, number>()
  #description: Uint8Array | undefined

  constructor(rendition: Rendition, ladder: Ladder, onFrame: (f: EncodedFrame) => void, onError: (e: Error) => void) {
    this.#gopFrames = ladder.gopFrames
    this.#encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const frameIndex = this.#take(chunk.timestamp)
        if (frameIndex === undefined) {
          onError(new Error(`encoder output for an unknown frame: ${chunk.timestamp}`))
          return
        }
        const description = meta?.decoderConfig?.description
        if (description) this.#description = toBytes(description)
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        const key = chunk.type === 'key'
        onFrame({
          rendition: rendition.name,
          frameIndex,
          key,
          timestampUs: chunk.timestamp,
          data,
          ...(key && this.#description && { description: this.#description }),
        })
      },
      error: (e) => onError(e instanceof Error ? e : new Error(String(e))),
    })
    this.#encoder.configure({
      codec: CODEC,
      width: rendition.width,
      height: rendition.height,
      bitrate: rendition.bitrate,
      framerate: ladder.framerate,
      latencyMode: 'realtime',
      hardwareAcceleration: ENCODER_ACCELERATION,
      avc: { format: 'avc' },
    })
  }

  /** Encodes `frame` (sized to this rendition); a key frame on a GoP boundary or when `forceKey`. */
  encode(frame: VideoFrame, frameIndex: number, forceKey = false): void {
    this.#pending.set(frame.timestamp, frameIndex)
    this.#encoder.encode(frame, { keyFrame: forceKey || frameIndex % this.#gopFrames === 0 })
  }

  get queueSize(): number {
    return this.#encoder.encodeQueueSize
  }

  close(): void {
    if (this.#encoder.state !== 'closed') this.#encoder.close()
    this.#pending.clear()
  }

  /** The frame index of `timestamp`, and forgets it and every frame encoded before it. */
  #take(timestamp: number): number | undefined {
    const frameIndex = this.#pending.get(timestamp)
    if (frameIndex === undefined) return undefined
    for (const pending of this.#pending.keys()) {
      this.#pending.delete(pending)
      if (pending === timestamp) break
    }
    return frameIndex
  }
}

function toBytes(source: AllowSharedBufferSource): Uint8Array {
  return source instanceof ArrayBuffer || source instanceof SharedArrayBuffer
    ? new Uint8Array(source.slice(0))
    : new Uint8Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength))
}
