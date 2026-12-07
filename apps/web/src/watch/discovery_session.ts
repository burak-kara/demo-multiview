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

import { logger } from 'moqtail/util'
import { background } from '../shell/background'
import type { DiscoveryClient } from './discovery'

const LOG = 'viewer/discovery-session'

/** One opening of the session, from `open` to its end: `client` once it is set up. */
interface Attempt {
  readonly client?: DiscoveryClient
}

/**
 * The viewer's own session for discovery, while no view's player holds the shared client (MOQtail
 * finding #31). At most one is opening or open.
 *
 * - `open` connects; once set up, the session's client goes to `onClient`.
 * - A session that ends by itself (`sessionterminated`) is dropped, not closed, and `onChange` is
 *   called; there is no retry. A session that does not open is logged and dropped.
 * - A session that sets up after it was replaced or closed is closed at once.
 */
export class DiscoverySession {
  readonly #connect: () => Promise<DiscoveryClient>
  readonly #onClient: (client: DiscoveryClient) => void
  readonly #onChange: () => void
  #current: Attempt | undefined

  constructor(
    connect: () => Promise<DiscoveryClient>,
    onClient: (client: DiscoveryClient) => void,
    onChange: () => void,
  ) {
    this.#connect = connect
    this.#onClient = onClient
    this.#onChange = onChange
  }

  /** The client of the open session; `undefined` while none is set up. */
  get client(): DiscoveryClient | undefined {
    return this.#current?.client
  }

  /** Opens a session; does nothing while one is opening or open. */
  open(): void {
    if (this.#current) return
    const attempt: Attempt = {}
    this.#current = attempt
    background(LOG, this.#open(attempt))
  }

  /**
   * The caller follows `shared` instead of this session from now on: unless `shared` is the
   * session's own client, the session is dropped at once and closed once `moved` resolves (the
   * caller has moved away from it). `moved` must not reject.
   */
  async replaceWith(shared: object, moved: Promise<void>): Promise<void> {
    if (!this.#current || shared === this.#current.client) return
    const client = this.#drop()
    if (!client) return
    await moved
    await disconnect(client)
  }

  /** Drops the session and closes it; resolves once it is closed. */
  async close(): Promise<void> {
    const client = this.#drop()
    if (client) await disconnect(client)
  }

  async #open(attempt: Attempt): Promise<void> {
    let client: DiscoveryClient
    try {
      client = await this.#connect()
    } catch (error) {
      logger.warn(LOG, 'the discovery session did not open', error)
      if (this.#current === attempt) this.#current = undefined
      return
    }
    if (this.#current !== attempt) {
      await disconnect(client)
      return
    }
    this.#current = { client }
    client.on('sessionterminated', this.#onTerminated)
    this.#onClient(client)
  }

  readonly #onTerminated = (reason?: unknown): void => {
    logger.warn(LOG, 'the discovery session ended', reason)
    this.#drop()
    this.#onChange()
  }

  /** Ends the current attempt at once and removes its listener; returns its client, if set up. */
  #drop(): DiscoveryClient | undefined {
    const client = this.#current?.client
    this.#current = undefined
    client?.off('sessionterminated', this.#onTerminated)
    return client
  }
}

/** Closes a discovery session; a failure is logged. */
async function disconnect(client: DiscoveryClient): Promise<void> {
  try {
    await client.disconnect()
  } catch (error) {
    logger.warn(LOG, 'the discovery session did not close', error)
  }
}
