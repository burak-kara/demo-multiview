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
/** Requests that wait for a reply of any kind. */
const REPLIED = new Set<Message['kind']>([...OK_ANSWERED, 'subscribe', 'fetch'])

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

/** A SUBSCRIBE the viewer sent, kept to notice its end. */
interface Sent {
  sourceId: string
  track: string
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
  readonly #updates: Update[] = []
  readonly #sent = new Map<bigint, Sent>()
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
    this.#timer = setInterval(() => this.#checkEnded(), ENDED_CHECK_MS)
  }

  detach(): void {
    this.#client?.off('messagesent', this.#onSent)
    this.#client?.off('messagereceived', this.#onReceived)
    clearInterval(this.#timer)
    this.#timer = undefined
    this.#client = undefined
    this.#waiting.clear()
    this.#updates.length = 0
    this.#sent.clear()
  }

  /**
   * A REQUEST_UPDATE went out for the SUBSCRIBE `subscribeRequestId` (see `TimelineFeed`). The
   * update carries a new request ID, so its row names the source only when exactly one
   * REQUEST_UPDATE row without a source has that priority.
   */
  requestUpdated(subscribeRequestId: bigint, priority: number): void {
    const track = this.#requestTrack(subscribeRequestId)
    const candidates = this.#updates.filter((update) => update.priority === priority && !update.row.sourceId)
    const [update] = candidates
    if (!track || !update || candidates.length !== 1) return
    update.row.sourceId = track.sourceId
    update.row.text += ` · ${track.sourceId}/${track.track}`
    if (update.reply) update.reply.sourceId = track.sourceId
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
      if (track) {
        row.sourceId = track.sourceId
        this.#sent.set(message.requestId, track)
      }
    }
    if (message.kind === 'requestUpdate' && message.parameters.subscriberPriority !== undefined) {
      this.#updates.push({ row, priority: message.parameters.subscriberPriority })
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
      case 'subscribeOk':
        // The client records the alias while it handles this message, after the event.
        setTimeout(() => this.#pairSubscribeOk(row, message.trackAlias), 0)
        return
      case 'requestOk':
        this.#pairReply(row, (kind) => OK_ANSWERED.has(kind))
        return
      case 'requestError':
        this.#pairReply(row, () => true)
        return
    }
  }

  /** Pairs SUBSCRIBE_OK `row` through its alias, once the client has recorded it. */
  #pairSubscribeOk(row: LogRow, alias: bigint): void {
    const requestId = this.#client?.subscriptions.get(alias)?.requestId
    const waiting = requestId === undefined ? undefined : this.#waiting.get(requestId)
    if (requestId === undefined || !waiting) return
    this.#waiting.delete(requestId)
    this.#pair(row, waiting.row)
  }

  /** Pairs a REQUEST_OK or REQUEST_ERROR with the one request waiting; an ambiguous reply clears the set. */
  #pairReply(row: LogRow, answers: (kind: Message['kind']) => boolean): void {
    const candidates = [...this.#waiting].filter(([, waiting]) => answers(waiting.kind))
    const [candidate] = candidates
    if (candidates.length !== 1 || !candidate) {
      if (candidates.length > 1) this.#waiting.clear()
      return
    }
    const [requestId, waiting] = candidate
    this.#waiting.delete(requestId)
    this.#pair(row, waiting.row)
    const update = this.#updates.find((entry) => entry.row === waiting.row)
    if (update) update.reply = row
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
    for (const [requestId, { sourceId, track }] of this.#sent) {
      const request = client.requests.get(requestId)
      if (request && !(request instanceof SubscribeRequest && request.isCanceled)) continue
      this.#sent.delete(requestId)
      const publisher = request instanceof SubscribeRequest && request.publishDone !== undefined
      const row = this.#add({
        direction: 'note',
        type: 'SUBSCRIPTION ENDED',
        requestId,
        sourceId,
        approximate: true,
        text: `req ${requestId} ${sourceId}/${track} · ${publisher ? 'PUBLISH_DONE (publisher)' : 'STOP_SENDING (subscriber)'}`,
      })
      this.#onEnded?.(sourceId, track, row.at)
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
