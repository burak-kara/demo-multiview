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

import { LiveTrackSource, type MOQtailClient } from 'moqtail/client'
import {
  DefaultPublisherPriorityProperty,
  FullTrackName,
  isRequestError,
  KeyValuePair,
  Location,
  LOCProperties,
  MoqtObject,
  ObjectForwardingPreference,
  Tuple,
} from 'moqtail/model'
import { logger } from 'moqtail/util'
import { buildCatalog } from './catalog'
import type { Ladder } from './config'
import type { EncodedFrame } from './encoder'
import { locationOf } from './numbering'

const LOG = 'publisher/broadcast'
const CATALOG_TRACK = 'catalog'
const CATALOG_PRIORITY = 0
const MEDIA_PRIORITY = 128
/** The catalog is re-sent this often, so a late subscriber gets it within one interval. */
const CATALOG_INTERVAL_MS = 2000

/** The LOC properties of a frame's object: capture time, frame marking, and on key frames the decoder description. */
export function objectProperties(frame: EncodedFrame): KeyValuePair[] {
  const props = new LOCProperties().addTimestamp(BigInt(frame.timestampUs)).addVideoFrameMarking(frame.key)
  if (frame.key && frame.description) props.addVideoConfig(frame.description)
  return props.build()
}

/** What a broadcast needs of the client: announce, publish and withdraw. */
export type BroadcastClient = Pick<
  MOQtailClient,
  'publishNamespace' | 'addOrUpdateTrack' | 'trackSources' | 'publish' | 'publishDone' | 'unpublishNamespace'
>

interface Publication {
  fullTrackName: FullTrackName
  controller: ReadableStreamDefaultController<MoqtObject>
  priority: number
  requestId?: bigint
}

/** One stream as an MSF broadcast: a catalog track and one LOC video track per rendition. */
export class StreamBroadcast {
  readonly #client: BroadcastClient
  readonly #label: string
  readonly #ladder: Ladder
  readonly #namespace: Tuple
  readonly #tracks = new Map<string, Publication>()
  #catalogGroup = 0n
  #catalogTimer: ReturnType<typeof setInterval> | undefined
  #announced = false

  /** `namespace` is the stream's full path, `multiview/<session>/<channel>`. */
  constructor(client: BroadcastClient, namespace: string, label: string, ladder: Ladder) {
    this.#client = client
    this.#label = label
    this.#ladder = ladder
    this.#namespace = Tuple.fromUtf8Path(namespace)
  }

  /** Announces the namespace, publishes the catalog and rendition tracks, and starts the catalog timer. */
  async start(): Promise<void> {
    const announced = await this.#client.publishNamespace(this.#namespace)
    if (isRequestError(announced)) throw new Error(`PUBLISH_NAMESPACE ${this.#namespace.toUtf8Path()} rejected`)
    this.#announced = true

    await this.#publish(CATALOG_TRACK, CATALOG_PRIORITY)
    for (const r of this.#ladder.renditions) await this.#publish(r.name, MEDIA_PRIORITY)

    this.#sendCatalog()
    this.#catalogTimer = setInterval(() => this.#sendCatalog(), CATALOG_INTERVAL_MS)
  }

  /** The relay accepted PUBLISH_NAMESPACE: viewers may have seen the stream. */
  get announced(): boolean {
    return this.#announced
  }

  /** Queues one encoded frame as a MOQT object on its rendition's track. */
  push(frame: EncodedFrame): void {
    const track = this.#tracks.get(frame.rendition)
    if (!track) return
    const { group, object } = locationOf(frame.frameIndex, this.#ladder.gopFrames)
    track.controller.enqueue(
      MoqtObject.newWithPayload(
        track.fullTrackName,
        new Location(group, object),
        track.priority,
        ObjectForwardingPreference.Subgroup,
        0n,
        objectProperties(frame),
        frame.data,
      ),
    )
  }

  /** Ends every publication and withdraws the namespace. */
  async stop(): Promise<void> {
    clearInterval(this.#catalogTimer)
    for (const track of this.#tracks.values()) {
      track.controller.close()
      if (track.requestId !== undefined) await this.#client.publishDone(track.requestId)
    }
    this.#tracks.clear()
    await this.#client.unpublishNamespace(this.#namespace)
  }

  /** Stops sending without a message to the relay: the session is gone, and the relay ends the namespace. */
  abandon(): void {
    clearInterval(this.#catalogTimer)
    this.#tracks.clear()
  }

  async #publish(name: string, priority: number): Promise<void> {
    const fullTrackName = FullTrackName.tryNew(this.#namespace, name)
    let controller!: ReadableStreamDefaultController<MoqtObject>
    const stream = new ReadableStream<MoqtObject>({ start: (c) => (controller = c) })
    this.#client.addOrUpdateTrack({
      fullTrackName,
      trackSource: { live: new LiveTrackSource(stream) },
      publisherPriority: priority,
    })
    const alias = this.#client.trackSources.get(fullTrackName.toString())?.trackAlias
    if (alias === undefined) throw new Error(`no track alias for ${fullTrackName.toString()}`)

    // forward=true: the relay receives every object, so it holds the current group and catalog
    const published = await this.#client.publish(fullTrackName, true, alias, undefined, [
      new DefaultPublisherPriorityProperty(priority),
    ])
    if (isRequestError(published)) throw new Error(`PUBLISH ${fullTrackName.toString()} rejected`)
    this.#tracks.set(name, { fullTrackName, controller, priority, requestId: published.requestId })
    logger.log(LOG, 'published', fullTrackName.toString())
  }

  #sendCatalog(): void {
    const track = this.#tracks.get(CATALOG_TRACK)
    if (!track) return
    const json = new TextEncoder().encode(JSON.stringify(buildCatalog(this.#label, this.#ladder)))
    track.controller.enqueue(
      MoqtObject.newWithPayload(
        track.fullTrackName,
        new Location(this.#catalogGroup++, 0n),
        track.priority,
        ObjectForwardingPreference.Subgroup,
        0n,
        null,
        json,
      ),
    )
  }
}
