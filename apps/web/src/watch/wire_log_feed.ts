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
import type { FullTrackName, Message, Setup, Tuple } from 'moqtail/model'
import { describe, describeSetup, messageType, type LogRow, type WireLog } from './wire_log'
import type { FeedClient } from './timeline_feed'

const decoder = new TextDecoder()
/** How often the feed checks whether a SUBSCRIBE ended (the client reports STOP_SENDING by no event). */
const ENDED_CHECK_MS = 100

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

/** A SUBSCRIBE the viewer sent: its row, to pair its SUBSCRIBE_OK, and whether it was seen accepted. */
interface Subscription {
  row: LogRow
  track: Sent | undefined
  accepted: boolean
  /** A PUBLISH_DONE arrived for it: the publisher ended it. */
  publishDone: boolean
}

/**
 * Feeds a {@link WireLog} from one client's control messages. Replies carry no request ID (they
 * travel on the request's own stream), so a reply is paired with its request only when the match
 * is certain; otherwise it is shown unpaired.
 */
export class WireLogFeed {
  readonly #log: WireLog
  readonly #prefix: string
  readonly #onEnded: ((sourceId: string, track: string, at: number) => void) | undefined
  readonly #waiting = new Map<bigint, Waiting>()
  /** REQUEST_UPDATE rows still without a source, oldest first; a settled row leaves. */
  readonly #updates: Update[] = []
  /** How many `requestUpdated` calls came for each priority since its group last settled. */
  readonly #updateCalls = new Map<number, number>()
  /** PUBLISH_DONE rows that wait for `peerpublishdone`, by the message that made them. */
  readonly #publishDones = new WeakMap<Message, LogRow>()
  /** Every SUBSCRIBE sent, until it ends. Ambiguous replies do not clear it. */
  readonly #subscriptions = new Map<bigint, Subscription>()
  #client: WireLogClient | undefined
  #origin: number | undefined
  #timer: ReturnType<typeof setInterval> | undefined

  /** `onEnded` is called once for each SUBSCRIBE that ended, with the time the feed noticed. */
  constructor(log: WireLog, prefix: Tuple, onEnded?: (sourceId: string, track: string, at: number) => void) {
    this.#log = log
    this.#prefix = prefix.toUtf8Path()
    this.#onEnded = onEnded
  }

  /** Follows `client`. Does nothing when it is the one already followed; another one replaces it. */
  attach(client: WireLogClient): void {
    if (client === this.#client) return
    this.detach()
    this.#client = client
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
    this.#timer = setInterval(() => this.#checkEnded(), ENDED_CHECK_MS)
  }

  detach(): void {
    this.#client?.off('messagesent', this.#onSent)
    this.#client?.off('messagereceived', this.#onReceived)
    this.#client?.off('peerpublishdone', this.#onPublishDone)
    clearInterval(this.#timer)
    this.#timer = undefined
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
      update.row.sourceId = track.sourceId
      update.row.text += ` · ${track.sourceId}/${track.track}`
      if (update.reply) update.reply.sourceId = track.sourceId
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
    if (message.kind === 'subscribe') {
      const track = this.#trackOf(message.fullTrackName)
      if (track) row.sourceId = track.sourceId
      this.#subscriptions.set(message.requestId, { row, track, accepted: false, publishDone: false })
    }
    if (message.kind === 'requestUpdate' && message.parameters.subscriberPriority !== undefined) {
      this.#updates.push({ row, priority: message.parameters.subscriberPriority })
      if (this.#updates.length > MAX_UNNAMED_UPDATES) this.#updates.shift()
    }
    if ('requestId' in message && REPLIED.has(message.kind))
      this.#waiting.set(message.requestId, { row, kind: message.kind })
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
        // The client records the alias while it handles this message, after the event.
        setTimeout(() => this.#pairSubscribeOk(row, message.trackAlias), 0)
        return
      case 'requestOk':
        this.#pairReply(row, (kind) => OK_ANSWERED.has(kind))
        return
      case 'requestError':
        {
          const requestId = this.#pairReply(row, () => true)
          if (requestId !== undefined) this.#subscriptions.delete(requestId)
        }
        return
    }
  }

  /** The client decoded a PUBLISH_DONE (after `messagereceived`) and knows its SUBSCRIBE: names the row's source. */
  readonly #onPublishDone = (message: Message, requestId: bigint): void => {
    const row = this.#publishDones.get(message)
    this.#publishDones.delete(message)
    const subscription = this.#subscriptions.get(requestId)
    if (subscription) subscription.publishDone = true
    const track = subscription?.track
    if (!row || !track) return
    row.requestId = requestId
    row.sourceId = track.sourceId
    row.text = [row.text, `${track.sourceId}/${track.track}`].filter(Boolean).join(' · ')
  }

  /** Pairs SUBSCRIBE_OK `row` through its alias, once the client has recorded it. */
  #pairSubscribeOk(row: LogRow, alias: bigint): void {
    const requestId = this.#client?.subscriptions.get(alias)?.requestId
    const subscription = requestId === undefined ? undefined : this.#subscriptions.get(requestId)
    if (requestId === undefined || !subscription) return
    this.#waiting.delete(requestId)
    subscription.accepted = true
    this.#pair(row, subscription.row)
  }

  /** Pairs a REQUEST_OK or REQUEST_ERROR with the one request waiting; an ambiguous reply clears the set. */
  #pairReply(row: LogRow, answers: (kind: Message['kind']) => boolean): bigint | undefined {
    const candidates = [...this.#waiting].filter(([, waiting]) => answers(waiting.kind))
    const [candidate] = candidates
    if (candidates.length !== 1 || !candidate) {
      if (candidates.length > 1) this.#waiting.clear()
      return undefined
    }
    const [requestId, waiting] = candidate
    this.#waiting.delete(requestId)
    this.#pair(row, waiting.row)
    const update = this.#updates.find((entry) => entry.row === waiting.row)
    if (update) update.reply = row
    return requestId
  }

  #pair(reply: LogRow, request: LogRow): void {
    if (request.requestId !== undefined) reply.requestId = request.requestId
    if (request.sourceId !== undefined) reply.sourceId = request.sourceId
    reply.rttMs = reply.at - request.at
  }

  /** Notes each SUBSCRIBE whose request left `client.requests` or was cancelled. */
  #checkEnded(): void {
    const client = this.#client
    if (!client) return
    const aliased = new Set([...client.subscriptions.values()].map((subscription) => subscription.requestId))
    for (const [requestId, subscription] of this.#subscriptions) {
      const request = client.requests.get(requestId)
      if (aliased.has(requestId)) subscription.accepted = true
      if (request && !(request instanceof SubscribeRequest && request.isCanceled)) continue
      this.#subscriptions.delete(requestId)
      this.#waiting.delete(requestId)
      // A SUBSCRIBE never seen accepted was refused or cancelled before its reply: no note.
      const { track } = subscription
      if (!subscription.accepted || !track) continue
      const { sourceId } = track
      const publisher =
        subscription.publishDone || (request instanceof SubscribeRequest && request.publishDone !== undefined)
      const row = this.#add({
        direction: 'note',
        type: 'SUBSCRIPTION ENDED',
        requestId,
        sourceId,
        approximate: true,
        text: `${sourceId}/${track.track} · ${publisher ? 'PUBLISH_DONE (publisher)' : 'STOP_SENDING (subscriber)'}`,
      })
      this.#onEnded?.(sourceId, track.track, row.at)
    }
  }

  #add(row: Omit<LogRow, 'at'>): LogRow {
    const full: LogRow = { at: performance.now() - (this.#origin ?? 0), ...row }
    this.#log.add(full)
    return full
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
