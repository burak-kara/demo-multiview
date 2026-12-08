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

import {
  HybridTrackSource,
  LiveTrackSource,
  type MOQtailClient,
  type ObjectCache,
  RingBufferObjectCache,
  type Track,
} from 'moqtail/client'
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
import { CATALOG_TRACK } from '../shell/session'
import { buildCatalog } from './catalog'
import type { Ladder } from './config'
import type { EncodedFrame } from './encoder'
import { TrackNumbering } from './numbering'

const LOG = 'publisher/broadcast'
const CATALOG_PRIORITY = 0
const MEDIA_PRIORITY = 128
/**
 * The catalog is sent once, as object 0 of group 0. Each broadcast's namespace is new (one session
 * per page load, and a stopped name is burnt), so group 0 never meets an older cached catalog.
 */
const CATALOG_LOCATION = new Location(0n, 0n)

/** The LOC properties of a frame's object: capture time, frame marking, and on key frames the decoder description. */
export function objectProperties(frame: EncodedFrame): KeyValuePair[] {
  const props = new LOCProperties().addTimestamp(BigInt(frame.timestampUs)).addVideoFrameMarking(frame.key)
  if (frame.key && frame.description) props.addVideoConfig(frame.description)
  return props.build()
}

/** What a broadcast needs of the client: announce, publish and withdraw. */
export type BroadcastClient = Pick<
  MOQtailClient,
  | 'publishNamespace'
  | 'addOrUpdateTrack'
  | 'removeTrack'
  | 'trackSources'
  | 'publish'
  | 'publishDone'
  | 'unpublishNamespace'
>

interface Publication {
  fullTrackName: FullTrackName
  /** The track as registered with the client: `removeTrack` takes this object. */
  track: Track
  controller: ReadableStreamDefaultController<MoqtObject>
  priority: number
  requestId?: bigint
}

/** One stream as an MSF broadcast: a catalog track and one LOC video track per rendition. */
export class StreamBroadcast {
  readonly #client: BroadcastClient
  readonly #ladder: Ladder
  readonly #namespace: Tuple
  /**
   * The catalog JSON, encoded once at construction. The catalog is sent once, so its
   * `generatedAt` (MSF-01 §5.1.2) is the time this broadcast built it.
   */
  readonly #catalogBytes: Uint8Array
  /**
   * The catalog object, kept for FETCH: when the relay's cache drops the catalog group, the
   * relay fetches it from this publisher to fill a new subscriber's join.
   */
  readonly #catalogCache = new RingBufferObjectCache(1)
  readonly #tracks = new Map<string, Publication>()
  /** The object numbering of each rendition track, by rendition name. */
  readonly #numbering = new Map<string, TrackNumbering>()
  #announceSent = false
  #stopped: Promise<void> | undefined

  /** `namespace` is the stream's full path, `multiview/<session>/<channel>`. */
  constructor(client: BroadcastClient, namespace: string, label: string, ladder: Ladder) {
    this.#client = client
    this.#ladder = ladder
    this.#namespace = Tuple.fromUtf8Path(namespace)
    this.#catalogBytes = new TextEncoder().encode(JSON.stringify(buildCatalog(label, ladder)))
    for (const r of ladder.renditions) this.#numbering.set(r.name, new TrackNumbering(ladder.gopFrames))
  }

  /**
   * Announces the namespace, publishes the catalog and rendition tracks, and sends the catalog.
   * When `signal` aborts, the start withdraws what it has announced and rejects with `signal.reason`.
   * A `stop()` during a start without a signal does not cancel it: callers pass a signal, or wait
   * for the start to settle before they stop.
   */
  async start(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    this.#announceSent = true
    const announced = await this.#client.publishNamespace(this.#namespace)
    if (isRequestError(announced)) {
      // A refused announce was seen by nobody: nothing to withdraw
      this.#announceSent = false
      throw new Error(`PUBLISH_NAMESPACE ${this.#namespace.toUtf8Path()} rejected`)
    }
    await this.#unlessAborted(signal)

    await this.#publish(CATALOG_TRACK, CATALOG_PRIORITY, signal, this.#catalogCache)
    for (const r of this.#ladder.renditions) await this.#publish(r.name, MEDIA_PRIORITY, signal)

    this.#sendCatalog()
  }

  /** PUBLISH_NAMESPACE has been sent: the relay may have accepted it, and viewers may have seen the stream. */
  get announceSent(): boolean {
    return this.#announceSent
  }

  /** Queues one encoded frame as a MOQT object on its rendition's track. */
  push(frame: EncodedFrame): void {
    const track = this.#tracks.get(frame.rendition)
    const numbering = this.#numbering.get(frame.rendition)
    if (!track || !numbering) return
    const { group, object } = numbering.locationOf(frame.frameIndex)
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

  /**
   * Ends every publication and withdraws the namespace. Every step runs even when one fails; the
   * first error is thrown at the end, and the others are logged. A second call returns the first
   * call's promise. It does not cancel a `start` that has no signal (see `start`).
   */
  stop(): Promise<void> {
    return (this.#stopped ??= this.#stop())
  }

  async #stop(): Promise<void> {
    const tracks = [...this.#tracks.values()]
    this.#tracks.clear()
    const errors: unknown[] = []
    const attempt = async (step: () => unknown): Promise<void> => {
      try {
        await step()
      } catch (e) {
        errors.push(e)
      }
    }
    for (const t of tracks) {
      await attempt(() => t.controller.close())
      await attempt(() => this.#client.removeTrack(t.track))
    }
    for (const { requestId } of tracks) {
      if (requestId !== undefined) await attempt(() => this.#client.publishDone(requestId))
    }
    if (this.#announceSent) await attempt(() => this.#client.unpublishNamespace(this.#namespace))
    if (errors.length === 0) return
    const [first, ...others] = errors
    for (const e of others) logger.warn(LOG, 'stop: a further step failed', e)
    throw first
  }

  /**
   * Stops sending without a message to the relay, because the session is gone. It does not call
   * `removeTrack`, which throws on an inactive session. It is final: a later `stop()` sends nothing.
   */
  abandon(): void {
    this.#stopped ??= Promise.resolve()
    for (const t of this.#tracks.values()) {
      try {
        t.controller.close()
      } catch (e) {
        logger.warn(LOG, 'close failed', e)
      }
    }
    this.#tracks.clear()
  }

  /** After an await: when `signal` has aborted, withdraws what the start sent and rejects with its reason. */
  async #unlessAborted(signal: AbortSignal | undefined): Promise<void> {
    if (!signal?.aborted) return
    try {
      await this.stop()
    } catch (e) {
      logger.warn(LOG, 'withdraw after abort failed', e)
    }
    throw signal.reason
  }

  /** `past`: a cache the track also answers FETCH from; without one the track is live only. */
  async #publish(name: string, priority: number, signal?: AbortSignal, past?: ObjectCache): Promise<void> {
    const fullTrackName = FullTrackName.tryNew(this.#namespace, name)
    let controller!: ReadableStreamDefaultController<MoqtObject>
    const stream = new ReadableStream<MoqtObject>({ start: (c) => (controller = c) })
    const track: Track = {
      fullTrackName,
      trackSource: past ? new HybridTrackSource(past, stream) : { live: new LiveTrackSource(stream) },
      publisherPriority: priority,
    }
    this.#client.addOrUpdateTrack(track)
    // Held from here on, so that a stop during the PUBLISH round trip also removes and closes it
    const publication: Publication = { fullTrackName, track, controller, priority }
    this.#tracks.set(name, publication)
    const alias = this.#client.trackSources.get(fullTrackName.toString())?.trackAlias
    if (alias === undefined) throw new Error(`no track alias for ${fullTrackName.toString()}`)

    // forward=true: the relay receives every object, so it holds the current group and catalog
    const published = await this.#client.publish(fullTrackName, true, alias, undefined, [
      new DefaultPublisherPriorityProperty(priority),
    ])
    if (!isRequestError(published)) publication.requestId = published.requestId
    await this.#unlessAborted(signal)
    if (isRequestError(published)) throw new Error(`PUBLISH ${fullTrackName.toString()} rejected`)
    logger.log(LOG, 'published', fullTrackName.toString())
  }

  #sendCatalog(): void {
    const track = this.#tracks.get(CATALOG_TRACK)
    if (!track) return
    const object = MoqtObject.newWithPayload(
      track.fullTrackName,
      CATALOG_LOCATION,
      track.priority,
      ObjectForwardingPreference.Subgroup,
      0n,
      null,
      this.#catalogBytes,
    )
    this.#catalogCache.add(object)
    track.controller.enqueue(object)
  }
}
