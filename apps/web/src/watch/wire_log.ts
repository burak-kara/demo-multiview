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
  PublishDoneStatusCode,
  RequestErrorCode,
  type FullTrackName,
  type Message,
  type MessageKind,
  type Setup,
} from 'moqtail/model'
import { Emitter } from 'moqtail/util'

const decoder = new TextDecoder()

/** One line of the wire log: a control message, or a note of the viewer's own. */
export interface LogRow {
  /** Milliseconds since the session start as the viewer saw it. */
  at: number
  direction: 'out' | 'in' | 'note'
  type: string
  requestId?: bigint
  sourceId?: string
  text: string
  /** Round-trip time of a reply whose request is certain. */
  rttMs?: number
}

/** The draft-22 name of each message kind; `setup` depends on the direction. */
const TYPES: Record<Exclude<MessageKind, 'setup'>, string> = {
  goAway: 'GOAWAY',
  subscribe: 'SUBSCRIBE',
  subscribeOk: 'SUBSCRIBE_OK',
  requestError: 'REQUEST_ERROR',
  requestUpdate: 'REQUEST_UPDATE',
  publishDone: 'PUBLISH_DONE',
  fetch: 'FETCH',
  fetchOk: 'FETCH_OK',
  trackStatus: 'TRACK_STATUS',
  publishNamespace: 'PUBLISH_NAMESPACE',
  requestOk: 'REQUEST_OK',
  namespace: 'NAMESPACE',
  namespaceDone: 'NAMESPACE_DONE',
  subscribeNamespace: 'SUBSCRIBE_NAMESPACE',
  subscribeTracks: 'SUBSCRIBE_TRACKS',
  publish: 'PUBLISH',
  publishSkipped: 'PUBLISH_SKIPPED',
}

/** The message type as draft-22 names it: `subscribeOk` is `SUBSCRIBE_OK`; setup depends on who sends it. */
export function messageType(kind: Message['kind'], direction: 'out' | 'in'): string {
  if (kind === 'setup') return direction === 'out' ? 'CLIENT_SETUP' : 'SERVER_SETUP'
  return TYPES[kind]
}

/** A namespace path without its leading slash and without `prefix` (a path such as `multiview`). */
const namespacePath = (path: string, prefix: string): string => {
  const bare = path.replace(/^\//, '')
  return prefix && bare.startsWith(`${prefix}/`) ? bare.slice(prefix.length + 1) : bare
}

const trackText = ({ namespace, name }: FullTrackName, prefix: string): string =>
  `${namespacePath(namespace.toUtf8Path(), prefix)}/${decoder.decode(name)}`

/** The SETUP options that are present, as text. */
export function describeSetup(setup: Setup): string {
  const { moqtImplementation, path, maxRequestUpdates, maxFilterRanges } = setup.options
  const parts: string[] = []
  if (moqtImplementation !== undefined) parts.push(moqtImplementation)
  if (path !== undefined) parts.push(`path ${path}`)
  if (maxRequestUpdates !== undefined) parts.push(`max request updates ${maxRequestUpdates}`)
  if (maxFilterRanges !== undefined) parts.push(`max filter ranges ${maxFilterRanges}`)
  return parts.join(' · ')
}

/**
 * The name of `code` in a numeric enum, else its hex value. The enum's reverse mapping is typed as
 * always present, but a code that the draft does not define has no name.
 */
const codeName = (names: Record<number, string>, code: number): string => names[code] ?? `0x${code.toString(16)}`

const reasonText = (code: string, reason: string): string => (reason ? `${code} ${reason}` : code)

/**
 * The fields that matter for a message, as text; fields it does not carry are left out. A track
 * shows as `<source>/<track>`: pass `prefix` (the namespace prefix, `multiview`) to drop it.
 */
export function describe(message: Message, prefix = ''): string {
  const parts: string[] = []
  switch (message.kind) {
    case 'setup':
      return describeSetup(message)
    case 'subscribe':
    case 'fetch':
      parts.push(trackText(message.fullTrackName, prefix))
      break
    case 'trackStatus':
    case 'publish':
      parts.push(trackText(message.fullTrackName, prefix), `alias ${message.trackAlias}`)
      break
    case 'subscribeOk':
      parts.push(`alias ${message.trackAlias}`)
      break
    case 'requestError':
      parts.push(reasonText(codeName(RequestErrorCode, message.errorCode), message.reasonPhrase))
      break
    case 'publishDone':
      parts.push(reasonText(codeName(PublishDoneStatusCode, message.statusCode), message.errorReason))
      break
    case 'goAway':
      if (message.newSessionUri) parts.push(message.newSessionUri)
      break
    case 'publishNamespace':
      parts.push(namespacePath(message.trackNamespace.toUtf8Path(), prefix))
      break
    case 'subscribeNamespace':
    case 'subscribeTracks':
      parts.push(namespacePath(message.trackNamespacePrefix.toUtf8Path(), ''))
      break
    case 'namespace':
    case 'namespaceDone':
      parts.push(namespacePath(message.trackNamespaceSuffix.toUtf8Path(), ''))
      break
    case 'publishSkipped':
      parts.push(`${namespacePath(message.trackNamespaceSuffix.toUtf8Path(), '')}/${decoder.decode(message.trackName)}`)
      break
    case 'fetchOk':
    case 'requestOk':
    case 'requestUpdate':
      break
  }
  if ('parameters' in message) {
    const { subscriberPriority, switchFrom } = message.parameters
    if (subscriberPriority !== undefined) parts.push(`prio ${subscriberPriority}`)
    if (switchFrom) parts.push('SWITCH_FROM')
  }
  return parts.join(' ')
}

/** The parts of a row as the log shows it, in the element and in {@link WireLog.toText}. */
export function formatRow(row: Readonly<LogRow>): { time: string; arrow: string; type: string; detail: string } {
  const arrow = row.direction === 'out' ? '→' : row.direction === 'in' ? '←' : '·'
  const detail = [
    row.requestId === undefined ? '' : `req ${row.requestId}`,
    row.text,
    row.rttMs === undefined ? '' : `${Math.round(row.rttMs)} ms`,
  ]
    .filter(Boolean)
    .join(' · ')
  return { time: `${Math.round(row.at)}`, arrow, type: row.type, detail }
}

/**
 * The last rows of the wire log; see {@link WireLog.rows}. It emits `change` with the row that
 * {@link WireLog.add} added or {@link WireLog.update} changed.
 */
export class WireLog extends Emitter<{ change: (row: LogRow) => void }> {
  readonly #limit: number
  readonly #rows: LogRow[] = []
  #frozen: LogRow[] | undefined

  constructor(limit = 500) {
    super()
    this.#limit = limit
  }

  /** How many rows the log keeps. */
  get limit(): number {
    return this.#limit
  }

  /** While paused, {@link rows} keeps showing the rows of the moment of the pause; added rows are kept. */
  get paused(): boolean {
    return this.#frozen !== undefined
  }

  set paused(paused: boolean) {
    this.#frozen = paused ? [...this.#rows] : undefined
  }

  add(row: LogRow): LogRow {
    this.#rows.push(row)
    if (this.#rows.length > this.#limit) this.#rows.shift()
    this.emit('change', row)
    return row
  }

  /** Changes the fields of a row that the log shows later (a reply's pairing, a source), then emits `change`. */
  update(row: LogRow, patch: Partial<Pick<LogRow, 'sourceId' | 'requestId' | 'rttMs' | 'text'>>): void {
    Object.assign(row, patch)
    this.emit('change', row)
  }

  /** The rows to show, oldest first; with `sourceId`, only the rows of that source. */
  rows(sourceId?: string): readonly Readonly<LogRow>[] {
    const rows = this.#frozen ?? this.#rows
    return sourceId === undefined ? [...rows] : rows.filter((row) => row.sourceId === sourceId)
  }

  /** The shown rows as text, one line each: `ms  →|←  TYPE  text`; with `sourceId`, only that source's rows. */
  toText(sourceId?: string): string {
    return this.rows(sourceId)
      .map((row) => {
        const { time, arrow, type, detail } = formatRow(row)
        return [time, arrow, type, detail].join('  ').trimEnd()
      })
      .join('\n')
  }
}
