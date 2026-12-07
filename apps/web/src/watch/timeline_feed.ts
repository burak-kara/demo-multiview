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

import { SubscribeRequest, type ClientEvents, type DataEvent, type MOQtailRequest } from 'moqtail/client'
import type { FullTrackName, Message, Tuple } from 'moqtail/model'
import type { PublishDone } from 'moqtail/model'
import { logger } from 'moqtail/util'
import type { TimelineModel } from './timeline_model'

const LOG = 'viewer/timeline'
const decoder = new TextDecoder()

/** What {@link TimelineFeed} uses of a `MOQtailClient` (the `PriorityClient` subset). */
export interface FeedClient {
  on<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  off<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  readonly requests: ReadonlyMap<bigint, MOQtailRequest>
  readonly subscriptions: ReadonlyMap<bigint, { readonly requestId: bigint }>
}

/**
 * Feeds a {@link TimelineModel} from one client: data events become bars and delays; SUBSCRIBE
 * and PUBLISH_DONE become markers, and `requestUpdated` adds REQUEST_UPDATE markers. Tracks outside the namespace prefix are ignored.
 */
export class TimelineFeed {
  readonly #model: TimelineModel
  readonly #prefix: string
  /** Incoming streams whose track was unknown at their header, by stream id. */
  readonly #unresolved = new Map<number, Extract<DataEvent, { kind: 'header' }>>()
  readonly #onTrack: ((track: TrackId) => void) | undefined
  /** The SUBSCRIBER_PRIORITY last seen for each track (`sourceId`, NUL, track), to restore a lane that was pruned. */
  readonly #priorities = new Map<string, number>()
  #client: FeedClient | undefined

  /**
   * `onTrack` is called each time the feed puts a header or a marker on a track's lane (which
   * may be new): the place to describe the lane, see `TimelineModel.describe`.
   */
  constructor(model: TimelineModel, prefix: Tuple, onTrack?: (track: TrackId) => void) {
    this.#model = model
    this.#prefix = prefix.toUtf8Path()
    this.#onTrack = onTrack
  }

  /** Follows `client`. Does nothing when it is the one already followed; another one replaces it. */
  attach(client: FeedClient): void {
    if (client === this.#client) return
    this.detach()
    this.#client = client
    client.on('dataevent', this.#onDataEvent)
    client.on('messagesent', this.#onMessageSent)
    client.on('peerpublishdone', this.#onPublishDone)
  }

  detach(): void {
    this.#client?.off('dataevent', this.#onDataEvent)
    this.#client?.off('messagesent', this.#onMessageSent)
    this.#client?.off('peerpublishdone', this.#onPublishDone)
    this.#client = undefined
    this.#unresolved.clear()
    this.#priorities.clear()
  }

  readonly #onDataEvent = (event: DataEvent): void => {
    switch (event.kind) {
      case 'header':
        if (event.direction !== 'in') return
        this.#openStream(event)
        return
      case 'object':
        this.#resolve(event.streamId)
        this.#model.object(event)
        return
      case 'end':
        this.#resolve(event.streamId)
        this.#unresolved.delete(event.streamId)
        this.#model.end(event)
        return
    }
  }

  /**
   * A stream can open before the response that names its alias (the client says so in its header
   * event), so an unresolved header waits for a later event of the same stream.
   */
  #openStream(header: Extract<DataEvent, { kind: 'header' }>): void {
    const track = this.#headerTrack(header)
    if (track) this.#header(header, track)
    else if (header.stream === 'subgroup') this.#unresolved.set(header.streamId, header)
  }

  /** Registers the waiting header of `streamId` once its track is known. */
  #resolve(streamId: number): void {
    const header = this.#unresolved.get(streamId)
    if (!header) return
    const track = this.#headerTrack(header)
    if (!track) return
    this.#unresolved.delete(streamId)
    this.#header(header, track)
  }

  readonly #onMessageSent = (message: Message): void => {
    const at = performance.now()
    if (message.kind === 'subscribe') {
      const track = this.#trackOf(message.fullTrackName)
      if (track)
        this.#mark(
          track,
          at,
          message.parameters.switchFrom ? 'SUBSCRIBE SWITCH_FROM' : 'SUBSCRIBE',
          message.parameters.subscriberPriority,
        )
    }
  }

  /**
   * A REQUEST_UPDATE went out for the SUBSCRIBE `requestId`: puts a marker on its track. The
   * client's `messagesent` cannot name that track (the update carries a new request ID), so the
   * sender of the update calls this, see `SubscriberPriority`.
   */
  requestUpdated(requestId: bigint, priority: number): void {
    const track = this.#requestTrack(requestId)
    if (track) this.#mark(track, performance.now(), `REQUEST_UPDATE ${priority}`, priority)
  }

  /**
   * The subscription of a lane ended at `at` with no PUBLISH_DONE (the viewer saw its request end):
   * puts an ENDED marker on the lane, unless the lane has ended already or does not exist.
   */
  endLane(sourceId: string, track: string, at: number): void {
    if (this.#model.ended(sourceId, track, at)) this.#model.marker(sourceId, track, at, 'ENDED')
  }

  readonly #onPublishDone = (_message: PublishDone, requestId: bigint): void => {
    const track = this.#requestTrack(requestId)
    if (!track) return
    const at = performance.now()
    this.#mark(track, at, 'PUBLISH_DONE')
    this.#model.ended(track.sourceId, track.track, at)
  }

  #header(header: Extract<DataEvent, { kind: 'header' }>, track: TrackId): void {
    this.#model.header(header, track)
    this.#touch(track)
  }

  /** Puts a marker on the lane; `priority`, when given, is the one now in force on the subscription. */
  #mark(track: TrackId, at: number, label: string, priority?: number): void {
    if (priority !== undefined) this.#priorities.set(priorityKey(track), priority)
    this.#model.marker(track.sourceId, track.track, at, label)
    this.#touch(track)
  }

  /** The lane of `track` exists (maybe new): gives it its priority and lets the owner describe it. */
  #touch(track: TrackId): void {
    const priority = this.#priorities.get(priorityKey(track))
    if (priority !== undefined) this.#model.describe(track.sourceId, track.track, { priority })
    this.#onTrack?.(track)
  }

  #headerTrack(event: Extract<DataEvent, { kind: 'header' }>): TrackId | undefined {
    if (event.fullTrackName) return this.#trackOf(event.fullTrackName)
    const client = this.#client
    if (!client || event.trackAlias === undefined) return undefined
    const requestId = client.subscriptions.get(event.trackAlias)?.requestId
    return requestId === undefined ? undefined : this.#requestTrack(requestId)
  }

  /** The track of a SUBSCRIBE request. */
  #requestTrack(requestId: bigint): TrackId | undefined {
    const request = this.#client?.requests.get(requestId)
    return request instanceof SubscribeRequest ? this.#trackOf(request.fullTrackName) : undefined
  }

  /** The source and track of a full track name, or `undefined` outside the prefix. */
  #trackOf({ namespace, name }: FullTrackName): TrackId | undefined {
    const path = namespace.toUtf8Path()
    if (!path.startsWith(`${this.#prefix}/`)) {
      logger.debug(LOG, `track outside ${this.#prefix}: ${path}`)
      return undefined
    }
    return { sourceId: path.slice(this.#prefix.length + 1), track: decoder.decode(name) }
  }
}

/** A track as the timeline names it. */
export interface TrackId {
  sourceId: string
  track: string
}

const priorityKey = ({ sourceId, track }: TrackId): string => `${sourceId}\0${track}`
