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

import { type ClientEvents, MOQtailClient } from 'moqtail/client'
import { FullTrackName, GroupOrder, isRequestError, Tuple } from 'moqtail/model'
import { Emitter, logger } from 'moqtail/util'
import { background } from '../shell/background'
import type { WireLogClient } from './wire_log_feed'

const LOG = 'viewer/discovery'
/** The lowest subscriber priority: the check carries no Objects, so it competes with nothing. */
const CHECK_PRIORITY = 255

/** What {@link SourceDirectory} uses of a `MOQtailClient`. */
export interface DirectoryClient {
  on<K extends keyof ClientEvents>(event: K, listener: ClientEvents[K]): void
  off<K extends keyof ClientEvents>(event: K, listener: ClientEvents[K]): void
  subscribeNamespace: Pick<MOQtailClient, 'subscribeNamespace'>['subscribeNamespace']
  subscribe: Pick<MOQtailClient, 'subscribe'>['subscribe']
  unsubscribe: Pick<MOQtailClient, 'unsubscribe'>['unsubscribe']
}

/** A session of the viewer's own for discovery: what the directory and the feeds use, and its end. */
export type DiscoveryClient = DirectoryClient & WireLogClient & { disconnect(reason?: unknown): Promise<void> }

type NamespaceSubscription = Awaited<ReturnType<DirectoryClient['subscribeNamespace']>>

/** The events of a {@link SourceDirectory}. */
export interface SourceDirectoryEvents {
  /**
   * The sorted list, after each change. `reset`: the list was cleared for a new client, which sends
   * NAMESPACE again for every known namespace; no source ended. `update`: a NAMESPACE whose
   * check was accepted, or NAMESPACE_DONE.
   */
  change: (sources: readonly string[], cause: 'reset' | 'update') => void
}

/** The source ID of a namespace suffix: its path without the leading `/`. */
function sourceId(suffix: Tuple): string {
  return suffix.toUtf8Path().replace(/^\//, '')
}

/**
 * The sources the relay serves under one namespace prefix, learned with SUBSCRIBE_NAMESPACE
 * (moqt-22 §9.15): NAMESPACE adds a source once its check is accepted, NAMESPACE_DONE removes it.
 * Emits `change` with the sorted list and its cause.
 *
 * The check is a SUBSCRIBE to the source's `checkTrack`, sent paused (FORWARD 0, so no Objects
 * come) and ended as soon as it is accepted. It is needed because the pinned relay's catch-up
 * also sends NAMESPACE for namespaces withdrawn from it, as long as it caches their tracks, and
 * never sends NAMESPACE_DONE for them; a SUBSCRIBE there gets DOES_NOT_EXIST.
 */
export class SourceDirectory extends Emitter<SourceDirectoryEvents> {
  readonly #prefix: Tuple
  readonly #path: string
  readonly #checkTrack: string
  readonly #found = new Set<string>()
  /** The running check of each source ID; a newer NAMESPACE or a NAMESPACE_DONE replaces or drops it. */
  readonly #checks = new Map<string, object>()
  #client: DirectoryClient | undefined
  #subscription: NamespaceSubscription | undefined

  /** `checkTrack`: the track of each source that a check subscribes to. */
  constructor(prefix: Tuple, checkTrack: string) {
    super()
    this.#prefix = prefix
    this.#path = prefix.toUtf8Path()
    this.#checkTrack = checkTrack
  }

  /** The source IDs now known, sorted. */
  get sources(): readonly string[] {
    return [...this.#found].sort()
  }

  /**
   * Subscribes to the prefix on `client`. Does nothing when `client` is already attached. A
   * different client replaces the old one: the list is cleared, at once and with cause `reset`,
   * because the relay sends NAMESPACE again for every known namespace. A REQUEST_ERROR is logged
   * and leaves the list empty.
   */
  async attach(client: DirectoryClient): Promise<void> {
    if (client === this.#client) return
    // `client` is the attached one from here on, so a `detach` during the awaits below ends it
    const previous = this.#release()
    this.#client = client
    client.on('peernamespace', this.#onNamespace)
    client.on('peernamespacedone', this.#onNamespaceDone)
    this.#found.clear()
    this.#emitChange('reset')
    if (previous) await this.#cancel(previous)
    if (this.#client !== client) return
    const subscription = await client.subscribeNamespace(this.#prefix)
    if (this.#client !== client) {
      await this.#cancel(subscription)
      return
    }
    if (isRequestError(subscription.response)) {
      logger.warn(LOG, `SUBSCRIBE_NAMESPACE ${this.#path} was refused`)
      return
    }
    this.#subscription = subscription
  }

  /** Stops listening to the client and ends the namespace subscription. Never throws. */
  async detach(): Promise<void> {
    const subscription = this.#release()
    if (subscription) await this.#cancel(subscription)
  }

  /** Stops listening to the client at once; returns its subscription, for the caller to end. */
  #release(): NamespaceSubscription | undefined {
    const client = this.#client
    const subscription = this.#subscription
    this.#client = undefined
    this.#subscription = undefined
    this.#checks.clear()
    client?.off('peernamespace', this.#onNamespace)
    client?.off('peernamespacedone', this.#onNamespaceDone)
    return subscription
  }

  async #cancel(subscription: NamespaceSubscription): Promise<void> {
    try {
      await subscription.cancel()
    } catch (error) {
      logger.warn(LOG, `ending SUBSCRIBE_NAMESPACE ${this.#path} failed`, error)
    }
  }

  readonly #onNamespace = (prefix: Tuple, suffix: Tuple): void => {
    const client = this.#client
    if (!client || prefix.toUtf8Path() !== this.#path) return
    const id = sourceId(suffix)
    if (this.#found.has(id) || this.#checks.has(id)) return

    const check = {}
    this.#checks.set(id, check)
    background(LOG, this.#check(client, id, check))
  }

  readonly #onNamespaceDone = (prefix: Tuple, suffix: Tuple): void => {
    if (prefix.toUtf8Path() !== this.#path) return
    const id = sourceId(suffix)
    this.#checks.delete(id)
    if (this.#found.delete(id)) this.#emitChange('update')
  }

  /**
   * Lists `id` when its check is accepted, and ends an accepted check at once. The answer counts
   * only while `client` is attached and `check` is still the running check of `id`.
   */
  async #check(client: DirectoryClient, id: string, check: object): Promise<void> {
    const fullTrackName = FullTrackName.tryNew(Tuple.fromUtf8Path(`${this.#path}/${id}`), this.#checkTrack)
    let reply: Awaited<ReturnType<DirectoryClient['subscribe']>>
    try {
      reply = await client.subscribe({
        fullTrackName,
        forward: false,
        priority: CHECK_PRIORITY,
        groupOrder: GroupOrder.Original,
      })
    } catch (error) {
      logger.warn(LOG, `the check of ${id} failed`, error)
      if (this.#checks.get(id) === check) this.#checks.delete(id)
      return
    }

    if (!isRequestError(reply)) background(LOG, client.unsubscribe(reply.requestId))
    if (client !== this.#client || this.#checks.get(id) !== check) return
    this.#checks.delete(id)
    if (isRequestError(reply)) {
      logger.log(LOG, `${id} is announced but not served: ${reply.reasonPhrase}`)
      return
    }

    this.#found.add(id)
    this.#emitChange('update')
  }

  #emitChange(cause: 'reset' | 'update'): void {
    this.emit('change', this.sources, cause)
  }
}

/**
 * A session on `url` for discovery only, set up: the viewer's SUBSCRIBE_NAMESPACE before a view's
 * player holds the shared client. The options are those the players' client
 * gets, since the viewer passes none.
 */
export async function openDiscovery(url: string): Promise<DiscoveryClient> {
  const client = new MOQtailClient({ url })
  await client.init()
  return client
}
