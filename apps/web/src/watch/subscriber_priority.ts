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
  SubscribeRequest,
  type ClientEvents,
  type DataEvent,
  type MOQtailRequest,
  type SubscribeUpdateOptions,
} from 'moqtail/client'
import type { Message, Tuple } from 'moqtail/model'
import { logger } from 'moqtail/util'

const LOG = 'viewer/priority'
const decoder = new TextDecoder()
/** The MSF catalog track name (MSF-01 §5): it carries no media, so its priority is left alone. */
const CATALOG_TRACK = 'catalog'

/** What {@link SubscriberPriority} uses of a `MOQtailClient`. */
export interface PriorityClient {
  on<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  off<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  readonly requests: ReadonlyMap<bigint, MOQtailRequest>
  readonly subscriptionAliasMap: ReadonlyMap<bigint, bigint>
  readonly subscriptions: ReadonlyMap<bigint, { readonly requestId: bigint }>
  subscribeUpdate(args: SubscribeUpdateOptions): Promise<void>
}

/** Called after each REQUEST_UPDATE: the SUBSCRIBE's request ID and the priority sent. */
export type OnPriorityUpdated = (requestId: bigint, priority: number) => void

/** Whether a subscription can take a REQUEST_UPDATE now, later, or never. */
type Readiness = 'ready' | 'waiting' | 'ended'

/**
 * Keeps the SUBSCRIBER_PRIORITY of one namespace's media subscriptions (every track but
 * `catalog`) at a target value, with REQUEST_UPDATE (moqt-22 §10.11). The player sends its
 * SUBSCRIBEs at a fixed priority and has no option to change it, so this follows them on the
 * client's events.
 *
 * `subscribeUpdate` closes the whole session when the request it updates has no track alias, no
 * subscription for that alias, or no open request stream; and the relay closes it when the
 * request was already ended by PUBLISH_DONE. So an update is sent only to a subscription that
 * owns its alias and is neither cancelled nor done. One case stays open: `unsubscribe` closes the
 * request stream before it marks the request cancelled, and the client does not expose the
 * stream, so an update in that moment still closes the session.
 *
 * The client records the alias while it handles
 * SUBSCRIBE_OK, after emitting it, and the message carries no request ID (it travels on the
 * request's own stream), so the waiting subscriptions are checked once that task is done. Each
 * incoming data stream header checks them again, in case the alias came later.
 * The relay reads the priority when it opens a stream, so an update applies from the next one.
 */
export class SubscriberPriority {
  readonly #namespace: Tuple
  readonly #onUpdated: OnPriorityUpdated
  /** Sent, but the alias is not known yet. */
  readonly #pending = new Set<bigint>()
  /** Accepted and updated at least once. */
  readonly #live = new Set<bigint>()
  #priority: number
  #client: PriorityClient | undefined

  constructor(namespace: Tuple, priority: number, onUpdated: OnPriorityUpdated) {
    this.#namespace = namespace
    this.#priority = priority
    this.#onUpdated = onUpdated
  }

  get priority(): number {
    return this.#priority
  }

  /** Follows `client`, in place of any earlier one (the player reconnected). */
  attach(client: PriorityClient): void {
    this.detach()
    this.#client = client
    client.on('messagesent', this.#onMessageSent)
    client.on('messagereceived', this.#onMessageReceived)
    client.on('dataevent', this.#onDataEvent)
  }

  detach(): void {
    this.#client?.off('messagesent', this.#onMessageSent)
    this.#client?.off('messagereceived', this.#onMessageReceived)
    this.#client?.off('dataevent', this.#onDataEvent)
    this.#client = undefined
    this.#pending.clear()
    this.#live.clear()
  }

  /** Sets the target and updates every live subscription; waiting ones get it once accepted. */
  setPriority(priority: number): void {
    if (priority === this.#priority) return
    this.#priority = priority

    for (const requestId of this.#live) {
      if (this.#readiness(requestId) === 'ready') this.#update(requestId)
      else this.#live.delete(requestId)
    }
  }

  readonly #onMessageSent = (message: Message): void => {
    if (message.kind !== 'subscribe') return
    const { namespace, name } = message.fullTrackName
    if (!namespace.equals(this.#namespace) || decoder.decode(name) === CATALOG_TRACK) return

    this.#pending.add(message.requestId)
  }

  readonly #onMessageReceived = (message: Message): void => {
    if (message.kind !== 'subscribeOk' || this.#pending.size === 0) return

    setTimeout(() => this.#acceptPending(), 0)
  }

  readonly #onDataEvent = (event: DataEvent): void => {
    if (event.kind !== 'header' || event.direction !== 'in') return

    this.#acceptPending()
  }

  /** Updates each waiting subscription whose alias is now known, and forgets ended ones. */
  #acceptPending(): void {
    for (const requestId of this.#pending) {
      const readiness = this.#readiness(requestId)
      if (readiness === 'waiting') continue

      this.#pending.delete(requestId)
      if (readiness === 'ready') {
        this.#live.add(requestId)
        this.#update(requestId)
      }
    }
  }

  #readiness(requestId: bigint): Readiness {
    const client = this.#client
    const request = client?.requests.get(requestId)
    if (!client || !(request instanceof SubscribeRequest)) return 'ended'
    if (request.isCanceled || request.publishDone !== undefined) return 'ended'

    const alias = client.subscriptionAliasMap.get(requestId)
    if (alias === undefined) return 'waiting'

    // subscribeUpdate updates whichever subscription holds the alias: a newer request may hold it
    return client.subscriptions.get(alias)?.requestId === requestId ? 'ready' : 'ended'
  }

  #update(requestId: bigint): void {
    const client = this.#client
    if (!client) return

    const priority = this.#priority
    client.subscribeUpdate({ subscriptionRequestId: requestId, priority }).then(
      () => this.#onUpdated(requestId, priority),
      (error: unknown) => logger.warn(LOG, `REQUEST_UPDATE for request ${requestId} failed`, error),
    )
  }
}
