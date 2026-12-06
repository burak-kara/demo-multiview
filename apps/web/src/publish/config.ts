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

/** What a stream shows: a camera, a screen share or the test pattern. */
export type SourceKind = 'camera' | 'screen' | 'test'

/** One encoding of a stream; `name` is the MOQT track name. */
export interface Rendition {
  name: 'high' | 'mid' | 'low'
  width: number
  height: number
  bitrate: number
}

/** The renditions, frame rate and GoP length of one source kind. */
export interface Ladder {
  framerate: number
  /** Frames per GoP: 2 s at the frame rate. Each GoP is one MOQT group. */
  gopFrames: number
  renditions: readonly Rendition[]
}

const HIGH = { name: 'high', width: 1280, height: 720 } as const
const LOW = { name: 'low', width: 320, height: 180 } as const

const CAMERA_LADDER: Ladder = {
  framerate: 30,
  gopFrames: 60,
  renditions: [
    { ...HIGH, bitrate: 2_000_000 },
    { ...LOW, bitrate: 250_000 },
  ],
}

export const LADDERS: Record<SourceKind, Ladder> = {
  camera: CAMERA_LADDER,
  screen: CAMERA_LADDER,
  test: {
    framerate: 10,
    gopFrames: 20,
    renditions: [
      { ...HIGH, bitrate: 1_000_000 },
      { name: 'mid', width: 640, height: 360, bitrate: 350_000 },
      { ...LOW, bitrate: 125_000 },
    ],
  },
}

/** The WebCodecs and catalog codec string: H.264 Constrained Baseline, level 3.1. */
export const CODEC = 'avc1.42e01f'

/**
 * Software encoding: measured on an M1 Pro, Chrome 158, the hardware H.264 encoders saturate at
 * about 5 sessions and fall to 23 fps, while the software encoders keep 30 fps.
 */
export const ENCODER_ACCELERATION: HardwareAcceleration = 'prefer-software'

/** The most streams one page publishes. */
export const MAX_STREAMS = 6

/** A valid channel name: it becomes the last element of the namespace, so it holds no `/`. */
export const CHANNEL_PATTERN = /^[a-z0-9-]{1,32}$/

/** The result of reading a comma-separated list of source names. */
export type SourceNamesResult = { ok: true; names: string[] } | { ok: false; error: string }

/** Reads a comma-separated list of source names; the first failing check gives the error. */
export function parseSourceNames(text: string): SourceNamesResult {
  if (text.trim() === '') return { ok: false, error: 'Enter at least one source name.' }
  const names = text.split(',').map((n) => n.trim())
  if (names.includes('')) return { ok: false, error: 'A source name is empty.' }
  const invalid = names.find((n) => !CHANNEL_PATTERN.test(n))
  if (invalid !== undefined)
    return {
      ok: false,
      error: `"${invalid}" is not a valid source name: use 1 to 32 characters from a-z, 0-9 and -.`,
    }
  const repeated = names.find((n, i) => names.indexOf(n) !== i)
  if (repeated !== undefined) return { ok: false, error: `"${repeated}" is named twice.` }
  if (names.length > MAX_STREAMS) return { ok: false, error: `Enter at most ${MAX_STREAMS} source names.` }
  return { ok: true, names }
}
