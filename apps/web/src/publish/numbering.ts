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

/**
 * Numbers the objects of one rendition track. The group is the frame's GoP, from its frame index,
 * so alternate tracks share group IDs. In a group, the object ID counts the frames sent: it starts
 * at 0 and increases by one (MSF-01 §6.2), so a frame that is not sent (a dropped tick, or a frame
 * the encoder dropped) leaves no gap. Frames come in frame index order.
 */
export class TrackNumbering {
  readonly #gopFrames: number
  #group: bigint | undefined
  #nextObject = 0n

  constructor(gopFrames: number) {
    this.#gopFrames = gopFrames
  }

  /** The MOQT location of the next frame sent, whose frame index is `frameIndex`. */
  locationOf(frameIndex: number): { group: bigint; object: bigint } {
    const group = BigInt(Math.floor(frameIndex / this.#gopFrames))
    if (group !== this.#group) {
      this.#group = group
      this.#nextObject = 0n
    }
    const object = this.#nextObject
    this.#nextObject++
    return { group, object }
  }
}
