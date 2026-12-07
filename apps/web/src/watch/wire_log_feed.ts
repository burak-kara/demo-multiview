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

import { SubscribeRequest } from 'moqtail/client'
import type { FullTrackName, Message, PublishDone, RequestError, Setup, SubscribeOk, Tuple } from 'moqtail/model'
import { describe, describeSetup, messageType, type LogRow, type WireLog } from './wire_log'
import type { FeedClient } from './timeline_feed'

const decoder = new TextDecoder()

/** What {@link WireLogFeed} uses of a `MOQtailClient`: the {@link FeedClient} subset and the server's SETUP. */
export type WireLogClient = FeedClient & { readonly serverSetup?: Setup }

/** Requests that a REQUEST_OK answers (moqt-22 §9.3 and the message list). */
const OK_ANSWERED = new Set<Message['kind']>([
  'publish',
  'requestUpdate',
  'trackStatus',
  'subscribeNamespace',
  'subscribeTracks',
  'publishNamespace',
])
/** Requests that wait for a reply of any kind (FETCH_OK is not paired, so a FETCH is left out). */
const REPLIED = new Set<Message['kind']>([...OK_ANSWERED, 'subscribe'])

/** How many REQUEST_UPDATE rows wait for a source at most (a call that never comes would keep one). */
const MAX_UNNAMED_UPDATES = 32

/** A request that was sent and waits for its reply. */
interface Waiting {
  row: LogRow
  kind: Message['kind']
  /** A SUBSCRIBE followed through its request, which pairs its reply: the heuristic never drops it. */
  followed: boolean
}

/** A REQUEST_UPDATE that went out; its subscription is named by {@link WireLogFeed.requestUpdated}. */
interface Update {
  row: LogRow
  priority: number
  reply?: LogRow
}

/** A source and track of the namespace prefix. */
interface Sent {
  sourceId: string
  track: string
}

/** A SUBSCRIBE the viewer sent: its row, to pair its reply, and whether it was accepted. */
interface Subscription {
  row: LogRow
  track: Sent | undefined
  accepted: boolean
  /** A PUBLISH_DONE arrived for it: the publisher ended it. */
  publishDone: boolean
}

/**
 * Feeds a {@link WireLog} from one client's control messages. Replies carry no request ID (they
 * travel on the request's own stream). A SUBSCRIBE's reply and end are followed through its
 * `SubscribeRequest`; any other reply is paired with its request only when the match is certain,
 * and otherwise shown unpaired.
 */
export class WireLogFeed {
  readonly #log: WireLog
  readonly #prefix: string
  readonly #onEnded: ((sourceId: string, track: string) => void) | undefined
  readonly #waiting = new Map<bigint, Waiting>()
  /** REQUEST_UPDATE rows still without a source, oldest first; a settled row leaves. */
  readonly #updates: Update[] = []
  /** How many `requestUpdated` calls came for each priority since its group last settled. */
  readonly #updateCalls = new Map<number, number>()
  /** PUBLISH_DONE rows that wait for `peerpublishdone`, by the message that made them. */
  readonly #publishDones = new WeakMap<Message, LogRow>()
  /** SUBSCRIBE_OK and REQUEST_ERROR rows, by the message that made them, until a SUBSCRIBE settles with it. */
  readonly #replyRows = new WeakMap<Message, LogRow>()
  /** Every SUBSCRIBE followed through its request, until it ends. Ambiguous replies do not clear it. */
  readonly #subscriptions = new Map<bigint, Subscription>()
  #client: WireLogClient | undefined
  /** The client emitted `sessionterminated`: the requests that end from now on end with the session. */
  #terminated = false
  #origin: number | undefined

  /** `onEnded` is called once for each accepted SUBSCRIBE of the prefix, as its request ends. */
  constructor(log: WireLog, prefix: Tuple, onEnded?: (sourceId: string, track: string) => void) {
    this.#log = log
    this.#prefix = prefix.toUtf8Path()
    this.#onEnded = onEnded
  }

  /** Follows `client`. Does nothing when it is the one already followed; another one replaces it. */
  attach(client: WireLogClient): void {
    if (client === this.#client) return
    this.detach()
    this.#client = client
    this.#terminated = false
    this.#origin ??= performance.now()
    const setup = client.serverSetup ? describeSetup(client.serverSetup) : ''
    this.#add({
      direction: 'note',
      type: 'SESSION',
      text: ['setup done before the viewer attached', ...(setup ? [`SERVER_SETUP ${setup}`] : [])].join(' · '),
    })
    client.on('messagesent', this.#onSent)
    client.on('messagereceived', this.#onReceived)
    client.on('peerpublishdone', this.#onPublishDone)
    client.on('sessionterminated', this.#onTerminated)
  }

  detach(): void {
    this.#client?.off('messagesent', this.#onSent)
    this.#client?.off('messagereceived', this.#onReceived)
    this.#client?.off('peerpublishdone', this.#onPublishDone)
    this.#client?.off('sessionterminated', this.#onTerminated)
    this.#client = undefined
    this.#waiting.clear()
    this.#updates.length = 0
    this.#updateCalls.clear()
    this.#subscriptions.clear()
  }

  /**
   * A REQUEST_UPDATE went out for the SUBSCRIBE `subscribeRequestId` (see `TimelineFeed`). The
   * update carries a new request ID, so its row names the source only when exactly one
   * REQUEST_UPDATE row without a source has that priority. Each row of a priority gets one call:
   * once the calls reach the rows and none could be named, the group is settled and its rows stay
   * without a source, so they cannot block a later update.
   */
  requestUpdated(subscribeRequestId: bigint, priority: number): void {
    const track = this.#requestTrack(subscribeRequestId)
    const candidates = this.#updates.filter((update) => update.priority === priority)
    const [update] = candidates
    const calls = (this.#updateCalls.get(priority) ?? 0) + 1
    if (track && update && candidates.length === 1) {
      this.#log.update(update.row, {
        sourceId: track.sourceId,
        text: `${update.row.text} · ${track.sourceId}/${track.track}`,
      })
      if (update.reply) this.#log.update(update.reply, { sourceId: track.sourceId })
    }
    if (update && calls < candidates.length) {
      this.#updateCalls.set(priority, calls)
      return
    }
    this.#updateCalls.delete(priority)
    this.#drop(priority)
  }

  /** Forgets the rows of `priority` that wait for a source. */
  #drop(priority: number): void {
    for (let i = this.#updates.length - 1; i >= 0; i--) {
      if (this.#updates[i]?.priority === priority) this.#updates.splice(i, 1)
    }
  }

  readonly #onSent = (message: Message): void => {
    const row = this.#add({
      direction: 'out',
      type: messageType(message.kind, 'out'),
      text: describe(message, this.#prefix.slice(1)),
      ...('requestId' in message && { requestId: message.requestId }),
    })
    const followed = message.kind === 'subscribe' && this.#follow(message.requestId, message.fullTrackName, row)
    if (message.kind === 'requestUpdate' && message.parameters.subscriberPriority !== undefined) {
      this.#updates.push({ row, priority: message.parameters.subscriberPriority })
      if (this.#updates.length > MAX_UNNAMED_UPDATES) this.#updates.shift()
    }
    if ('requestId' in message && REPLIED.has(message.kind))
      this.#waiting.set(message.requestId, { row, kind: message.kind, followed })
  }

  readonly #onReceived = (message: Message): void => {
    const row = this.#add({
      direction: 'in',
      type: messageType(message.kind, 'in'),
      text: describe(message, this.#prefix.slice(1)),
    })
    switch (message.kind) {
      case 'publishDone':
        this.#publishDones.set(message, row)
        return
      case 'subscribeOk':
        this.#replyRows.set(message, row)
        return
      case 'requestOk':
        this.#pairReply(row, (kind) => OK_ANSWERED.has(kind))
        return
      case 'requestError':
        // A followed SUBSCRIBE's own request pairs it when it settles. The heuristic pairs the other
        // requests, and also a followed SUBSCRIBE that is the only candidate, with the same result.
        this.#replyRows.set(message, row)
        this.#pairReply(row, () => true)
        return
    }
  }

  /**
   * The session ended: `closeSession` finishes every request in the same task, before their `done`
   * callbacks run. This holds for a local close only: when the relay closes the session, a request
   * stream can end before `sessionterminated`, so it may be noted as "request stream closed".
   */
  readonly #onTerminated = (): void => {
    this.#terminated = true
  }

  /** The client decoded a PUBLISH_DONE (after `messagereceived`) and knows its SUBSCRIBE: names the row's source. */
  readonly #onPublishDone = (message: Message, requestId: bigint): void => {
    const row = this.#publishDones.get(message)
    this.#publishDones.delete(message)
    const subscription = this.#subscriptions.get(requestId)
    if (subscription) subscription.publishDone = true
    const track = subscription?.track
    if (!row || !track) return
    this.#log.update(row, {
      requestId,
      sourceId: track.sourceId,
      text: [row.text, `${track.sourceId}/${track.track}`].filter(Boolean).join(' · '),
    })
  }

  /**
   * Follows the SUBSCRIBE `requestId` through its request, which the client stores before it
   * sends: the request settles with the reply, and its `done` resolves when it ends. Returns
   * whether it is followed: a SUBSCRIBE the client does not track (one sent again after GOAWAY,
   * under a new request ID) is not.
   */
  #follow(requestId: bigint, fullTrackName: FullTrackName, row: LogRow): boolean {
    const client = this.#client
    const track = this.#trackOf(fullTrackName)
    if (track) this.#log.update(row, { sourceId: track.sourceId })
    const request = client?.requests.get(requestId)
    if (!client || !(request instanceof SubscribeRequest)) return false
    this.#subscriptions.set(requestId, { row, track, accepted: false, publishDone: false })
    request.then(
      (reply) => this.#onSubscribeReply(client, requestId, reply),
      () => undefined,
    )
    void request.done.then((publishDone) => this.#onSubscribeDone(client, request, publishDone))
    return true
  }

  /** The SUBSCRIBE `requestId` of `client` got `reply`: pairs its row, and notes an acceptance. */
  #onSubscribeReply(client: WireLogClient, requestId: bigint, reply: SubscribeOk | RequestError): void {
    if (client !== this.#client) return
    this.#waiting.delete(requestId)
    const row = this.#replyRows.get(reply)
    this.#replyRows.delete(reply)
    const subscription = this.#subscriptions.get(requestId)
    if (!subscription) return
    if (row) this.#pair(row, subscription.row)
    if (reply.kind === 'subscribeOk') subscription.accepted = true
    else this.#subscriptions.delete(requestId)
  }

  /**
   * The SUBSCRIBE `request` of `client` ended: notes the end of an accepted one, and who ended it.
   * A session that ended ends every request: the session's end is the news, so no note.
   */
  #onSubscribeDone(client: WireLogClient, request: SubscribeRequest, publishDone: PublishDone | undefined): void {
    if (client !== this.#client) return
    const { requestId } = request
    this.#waiting.delete(requestId)
    const subscription = this.#subscriptions.get(requestId)
    this.#subscriptions.delete(requestId)
    // A SUBSCRIBE never accepted was refused or cancelled before its reply: no note.
    const track = subscription?.track
    if (this.#terminated || !subscription?.accepted || !track) return
    const { sourceId } = track
    const cause =
      publishDone !== undefined || subscription.publishDone
        ? 'PUBLISH_DONE (publisher)'
        : request.isCanceled
          ? 'STOP_SENDING (subscriber)'
          : 'request stream closed'
    this.#add({
      direction: 'note',
      type: 'SUBSCRIPTION ENDED',
      requestId,
      sourceId,
      text: `${sourceId}/${track.track} · ${cause}`,
    })
    this.#onEnded?.(sourceId, track.track)
  }

  /**
   * Pairs a REQUEST_OK or REQUEST_ERROR with the one request waiting. An ambiguous reply drops
   * its candidates, except the followed SUBSCRIBEs: they wait until their own request settles.
   */
  #pairReply(row: LogRow, answers: (kind: Message['kind']) => boolean): void {
    const candidates = [...this.#waiting].filter(([, waiting]) => answers(waiting.kind))
    const [candidate] = candidates
    if (candidates.length !== 1 || !candidate) {
      if (candidates.length > 1) {
        for (const [requestId, waiting] of candidates) {
          if (!waiting.followed) this.#waiting.delete(requestId)
        }
      }
      return
    }
    const [requestId, waiting] = candidate
    this.#waiting.delete(requestId)
    this.#pair(row, waiting.row)
    const update = this.#updates.find((entry) => entry.row === waiting.row)
    if (update) update.reply = row
  }

  #pair(reply: LogRow, request: LogRow): void {
    this.#log.update(reply, {
      ...(request.requestId !== undefined && { requestId: request.requestId }),
      ...(request.sourceId !== undefined && { sourceId: request.sourceId }),
      rttMs: reply.at - request.at,
    })
  }

  #add(row: Omit<LogRow, 'at'>): LogRow {
    return this.#log.add({ at: performance.now() - (this.#origin ?? 0), ...row })
  }

  #requestTrack(requestId: bigint): Sent | undefined {
    const request = this.#client?.requests.get(requestId)
    return request instanceof SubscribeRequest ? this.#trackOf(request.fullTrackName) : undefined
  }

  /** The source and track of a full track name, or `undefined` outside the prefix. */
  #trackOf({ namespace, name }: FullTrackName): Sent | undefined {
    const path = namespace.toUtf8Path()
    if (!path.startsWith(`${this.#prefix}/`)) return undefined
    return { sourceId: path.slice(this.#prefix.length + 1), track: decoder.decode(name) }
  }
}
