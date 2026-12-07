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
import type { Tuple } from 'moqtail/model'
import { Emitter, logger } from 'moqtail/util'
import type { WireLogClient } from './wire_log_feed'

const LOG = 'viewer/discovery'

/** What {@link SourceDirectory} uses of a `MOQtailClient`. */
export interface DirectoryClient {
  on<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  off<K extends keyof ClientEvents & string>(event: K, listener: ClientEvents[K]): void
  subscribeNamespace(prefix: Tuple): Promise<{ response: { kind: string }; cancel(): Promise<void> }>
}

/** A session of the viewer's own for discovery: what the directory and the feeds use, and its end. */
export type DiscoveryClient = DirectoryClient & WireLogClient & { disconnect(reason?: unknown): Promise<void> }

type NamespaceSubscription = Awaited<ReturnType<DirectoryClient['subscribeNamespace']>>

/** The events of a {@link SourceDirectory}. */
export interface SourceDirectoryEvents {
  /**
   * The sorted list, after each change. `reset`: the list was cleared for a new client, which sends
   * NAMESPACE again for every known namespace; no source ended. `update`: NAMESPACE or
   * NAMESPACE_DONE.
   */
  change: (sources: readonly string[], cause: 'reset' | 'update') => void
}

/** The source ID of a namespace suffix: its path without the leading `/`. */
function sourceId(suffix: Tuple): string {
  return suffix.toUtf8Path().replace(/^\//, '')
}

/**
 * The sources the relay knows under one namespace prefix, learned with SUBSCRIBE_NAMESPACE
 * (moqt-22 §9.15): NAMESPACE adds a source, NAMESPACE_DONE removes it. Emits `change` with the
 * sorted list and its cause.
 */
export class SourceDirectory extends Emitter<SourceDirectoryEvents> {
  readonly #prefix: Tuple
  readonly #path: string
  readonly #found = new Set<string>()
  #client: DirectoryClient | undefined
  #subscription: NamespaceSubscription | undefined

  constructor(prefix: Tuple) {
    super()
    this.#prefix = prefix
    this.#path = prefix.toUtf8Path()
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
    if (subscription.response.kind === 'requestError') {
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
    if (prefix.toUtf8Path() !== this.#path) return
    const id = sourceId(suffix)
    if (this.#found.has(id)) return
    this.#found.add(id)
    this.#emitChange('update')
  }

  readonly #onNamespaceDone = (prefix: Tuple, suffix: Tuple): void => {
    if (prefix.toUtf8Path() !== this.#path) return
    if (this.#found.delete(sourceId(suffix))) this.#emitChange('update')
  }

  #emitChange(cause: 'reset' | 'update'): void {
    this.emit('change', this.sources, cause)
  }
}

/**
 * A session on `url` for discovery only, set up: the viewer's SUBSCRIBE_NAMESPACE before a view's
 * player holds the shared client (MOQtail finding #31). The options are those the players' client
 * gets, since the viewer passes none.
 */
export async function openDiscovery(url: string): Promise<DiscoveryClient> {
  const client = new MOQtailClient({ url })
  await client.init()
  return client
}
