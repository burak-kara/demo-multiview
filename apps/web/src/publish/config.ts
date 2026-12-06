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

/** The video codecs the publisher can encode with; the default is chosen by measurement. */
export type CodecChoice = 'avc' | 'hevc'

/**
 * Measured on an M1 Pro, Chrome 158, 5 cameras x (720p + 180p) at 30 fps: H.264 in software keeps
 * all 10 encoders at 30 fps; the hardware H.264 encoders fall to 23 fps, and HEVC (hardware or
 * software) to 1 fps or less.
 */
export const DEFAULT_CODEC: CodecChoice = 'avc'

/** Software encoding, for the same measurement: the hardware encoders saturate at about 5 sessions. */
export const ENCODER_ACCELERATION: HardwareAcceleration = 'prefer-software'

/** The WebCodecs and catalog codec string of each choice. */
export const CODEC_STRING: Record<CodecChoice, string> = { avc: 'avc1.42e01f', hevc: 'hvc1.1.6.L93.B0' }

/** One encoding of a camera; `name` is the MOQT track name. */
export interface Rendition {
  name: 'high' | 'low'
  width: number
  height: number
  bitrate: number
}

export const RENDITIONS: readonly Rendition[] = [
  { name: 'high', width: 1280, height: 720, bitrate: 2_000_000 },
  { name: 'low', width: 320, height: 180, bitrate: 250_000 },
]

export const FRAMERATE = 30

/** Frames per GoP: 2 s at 30 fps. Each GoP is one MOQT group. */
export const GOP_FRAMES = 60

/** A test-pattern camera. Each camera is its own MSF broadcast; `index` is its 1-based position in the list. */
export interface CameraSpec {
  index: number
  name: string
}

/** The MOQT namespace of a camera, as a `/`-separated path: `multiview/sport`. */
export function cameraNamespace(name: string): string {
  return `multiview/${name}`
}

/** A valid source name: it becomes the last element of the namespace, so it holds no `/`. */
export const SOURCE_NAME_PATTERN = /^[a-z0-9-]{1,32}$/

/** The most sources one page publishes: the measured load, see README "Codec". */
export const MAX_SOURCES = 5

/** The source names the page offers at first. */
export const DEFAULT_SOURCE_NAMES: readonly string[] = ['cam-1', 'cam-2', 'cam-3', 'cam-4', 'cam-5']

/** The result of reading a comma-separated list of source names. */
export type SourceNamesResult = { ok: true; names: string[] } | { ok: false; error: string }

/** Reads a comma-separated list of source names; the first failing check gives the error. */
export function parseSourceNames(text: string): SourceNamesResult {
  if (text.trim() === '') return { ok: false, error: 'Enter at least one source name.' }
  const names = text.split(',').map((n) => n.trim())
  if (names.includes('')) return { ok: false, error: 'A source name is empty.' }
  const invalid = names.find((n) => !SOURCE_NAME_PATTERN.test(n))
  if (invalid !== undefined)
    return {
      ok: false,
      error: `"${invalid}" is not a valid source name: use 1 to 32 characters from a-z, 0-9 and -.`,
    }
  const repeated = names.find((n, i) => names.indexOf(n) !== i)
  if (repeated !== undefined) return { ok: false, error: `"${repeated}" is named twice.` }
  if (names.length > MAX_SOURCES) return { ok: false, error: `Enter at most ${MAX_SOURCES} source names.` }
  return { ok: true, names }
}
