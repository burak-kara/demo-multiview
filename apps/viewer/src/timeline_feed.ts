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
 * Feeds a {@link TimelineModel} from one client: data events become bars and delays; SUBSCRIBE,
 * REQUEST_UPDATE and PUBLISH_DONE become markers. Tracks outside the namespace prefix are ignored.
 */
export class TimelineFeed {
  readonly #model: TimelineModel
  readonly #prefix: string
  /** Incoming streams whose track was unknown at their header, by stream id. */
  readonly #unresolved = new Map<number, Extract<DataEvent, { kind: 'header' }>>()
  #client: FeedClient | undefined

  constructor(model: TimelineModel, prefix: Tuple) {
    this.#model = model
    this.#prefix = prefix.toUtf8Path()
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
    if (track) this.#model.header(header, track)
    else if (header.stream === 'subgroup') this.#unresolved.set(header.streamId, header)
  }

  /** Registers the waiting header of `streamId` once its track is known. */
  #resolve(streamId: number): void {
    const header = this.#unresolved.get(streamId)
    if (!header) return
    const track = this.#headerTrack(header)
    if (!track) return
    this.#unresolved.delete(streamId)
    this.#model.header(header, track)
  }

  readonly #onMessageSent = (message: Message): void => {
    const at = performance.now()
    if (message.kind === 'subscribe') {
      const track = this.#trackOf(message.fullTrackName)
      if (track)
        this.#model.marker(
          track.sourceId,
          track.track,
          at,
          message.parameters.switchFrom ? 'SUBSCRIBE SWITCH_FROM' : 'SUBSCRIBE',
        )
    } else if (message.kind === 'requestUpdate') {
      const priority = message.parameters.subscriberPriority
      const track = this.#requestTrack(message.requestId)
      if (track && priority !== undefined)
        this.#model.marker(track.sourceId, track.track, at, `REQUEST_UPDATE ${priority}`)
    }
  }

  readonly #onPublishDone = (_message: PublishDone, requestId: bigint): void => {
    const track = this.#requestTrack(requestId)
    if (!track) return
    const at = performance.now()
    this.#model.marker(track.sourceId, track.track, at, 'PUBLISH_DONE')
    this.#model.ended(track.sourceId, track.track, at)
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

interface TrackId {
  sourceId: string
  track: string
}
