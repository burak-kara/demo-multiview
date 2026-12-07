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

import type { MOQtailClient } from 'moqtail/client'
import { logger } from 'moqtail/util'
import type { BroadcastClient } from './broadcast'

const LOG = 'publisher/connection'

/** What the publish connection and its broadcasts use of a `MOQtailClient`. */
export type ConnectionClient = Pick<MOQtailClient, 'init' | 'disconnect' | 'on'> & BroadcastClient

/**
 * One connect attempt to `url`; `up` once `init()` resolved and the attempt was still current.
 * `holders` are the hold tokens of the starts that use it; `fail` rejects `ready`.
 */
interface Attempt {
  url: string
  client: ConnectionClient
  holders: Set<number>
  ready: Promise<ConnectionClient>
  fail: (e: Error) => void
  up: boolean
}

/**
 * The publish connection of a page: one client for every stream, opened by the first start.
 * Each stream holds the connection from its start until it released it; when the last holder
 * releases it, the client is closed, and the next start connects anew to the URL it gives.
 * When the relay sends GOAWAY or the session ends, the client is disconnected (the relay then
 * drops its announcements), forgotten and reported lost; the next start connects anew.
 */
export class PublishConnection {
  readonly #create: (url: string) => ConnectionClient
  readonly #onLost: (message: string) => void
  #current: Attempt | undefined

  constructor(create: (url: string) => ConnectionClient, onLost: (message: string) => void) {
    this.#create = create
    this.#onLost = onLost
  }

  /**
   * The connected client to `url`, held by the hold token `holder` until `release(holder)`.
   * Concurrent calls share one connect. Rejects when the connect fails, or when a client to
   * another URL is still held: one page publishes to one relay at a time.
   */
  client(url: string, holder: number): Promise<ConnectionClient> {
    const current = this.#current
    if (current !== undefined && current.url !== url)
      return Promise.reject(new Error(`the relay ${current.url} is still in use`))
    const attempt = current ?? this.#open(url)
    attempt.holders.add(holder)
    return attempt.ready
  }

  /**
   * The hold token `holder` no longer uses the client; the last holder closes it. A release after a loss
   * or a close, or a second release, does nothing.
   */
  release(holder: number): void {
    const holders = this.#current?.holders
    if (!holders?.delete(holder) || holders.size > 0) return
    this.close().catch((e: unknown) => logger.error(LOG, 'disconnect failed', e))
  }

  /**
   * Disconnects the client, if any, without reporting a loss; the next `client()` connects anew.
   * An attempt still connecting fails at once: its `init()` may never settle.
   */
  async close(): Promise<void> {
    const attempt = this.#current
    this.#current = undefined
    if (attempt === undefined) return
    if (!attempt.up) attempt.fail(new Error('the publish connection was closed'))
    await attempt.client.disconnect()
  }

  #open(url: string): Attempt {
    const client = this.#create(url)
    const { promise, resolve, reject } = Promise.withResolvers<ConnectionClient>()
    const attempt: Attempt = { url, client, holders: new Set(), ready: promise, fail: reject, up: false }
    this.#current = attempt

    // A loss before `init()` resolves is a failed connect, reported by `ready` and not by `onLost`
    let lostBeforeUp: string | undefined
    const lose = (message: string) => {
      if (this.#current !== attempt) return
      if (!attempt.up) {
        lostBeforeUp ??= message
        return
      }
      this.#current = undefined
      logger.warn(LOG, 'connection lost:', message)
      client.disconnect().catch((e: unknown) => logger.error(LOG, 'disconnect failed', e))
      this.#onLost(message)
    }
    client.on('goaway', () => lose('the relay sent GOAWAY'))
    client.on('sessionterminated', (reason) => lose(`the session ended: ${describe(reason)}`))

    const connect = async (): Promise<ConnectionClient> => {
      try {
        await client.init()
        if (lostBeforeUp !== undefined) throw new Error(lostBeforeUp)
        if (this.#current !== attempt) throw new Error('the publish connection was closed')
      } catch (e) {
        // An attempt that is no longer current was closed, and `close()` disconnected it
        if (this.#current === attempt) {
          this.#current = undefined
          await client.disconnect().catch((d: unknown) => logger.error(LOG, 'disconnect failed', d))
        }
        throw e
      }
      attempt.up = true
      return client
    }
    connect().then(resolve, reject)
    return attempt
  }
}

function describe(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
