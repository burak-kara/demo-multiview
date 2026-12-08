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
  type DataHeaderEvent,
  type DataStreamEndEvent,
  type MOQtailRequest,
  type SubscribeOptions,
  type SubscribeResult,
  type SubscribeUpdateOptions,
} from 'moqtail/client'
import {
  FullTrackName,
  RequestErrorCode,
  requestError,
  requestOk,
  Tuple,
  type RequestError,
  type Setup,
} from 'moqtail/model'
import { Emitter } from 'moqtail/util'
import type { ViewHandle } from './app'
import type { DirectoryClient } from './discovery'
import type { Choice } from './ladder'
import type { SourceState, SourceViewEvents, ViewClient } from './source_view'
import './elements/multiview_view'

/** A `MOQtailClient` stand-in for `SubscriberPriority`: the maps it reads and the events it follows. */
export class FakeClient extends Emitter<ClientEvents> {
  readonly requests = new Map<bigint, MOQtailRequest>()
  readonly subscriptionAliasMap = new Map<bigint, bigint>()
  readonly subscriptions = new Map<bigint, { requestId: bigint }>()
  readonly updates: SubscribeUpdateOptions[] = []
  /** The prefixes of each SUBSCRIBE_NAMESPACE sent, as paths. */
  readonly namespacePrefixes: string[] = []
  /** How many namespace subscriptions were cancelled. */
  cancelCount = 0
  /** The server's SETUP, as the real client keeps it after `init()`. */
  serverSetup?: Setup
  /** The answer to SUBSCRIBE_NAMESPACE; REQUEST_OK when unset. */
  namespaceReply?: 'requestOk' | 'requestError'
  /** How many times the session was closed. */
  disconnectCount = 0
  /** Namespaces, as paths, whose tracks do not exist: `subscribe` there gets DOES_NOT_EXIST. */
  readonly retired = new Set<string>()
  /** When true, each `subscribe` waits in `checks` until a test answers it. */
  holdChecks = false
  /** Each `subscribe` call and its answer. */
  readonly checks: { args: SubscribeOptions; answer(reply: 'ok' | 'error' | Error): void }[] = []
  /** The request IDs given to `unsubscribe`. */
  readonly unsubscribed: bigint[] = []
  #nextRequestId = 1000n
  readonly #listeners = new Map<string, Set<unknown>>()

  override on<K extends keyof ClientEvents>(event: K, listener: ClientEvents[K]): void {
    this.#listeners.set(event, (this.#listeners.get(event) ?? new Set()).add(listener))
    super.on(event, listener)
  }

  override off<K extends keyof ClientEvents>(event: K, listener: ClientEvents[K]): void {
    this.#listeners.get(event)?.delete(listener)
    super.off(event, listener)
  }

  /** How many listeners `event` has now. */
  listenerCount(event: keyof ClientEvents): number {
    return this.#listeners.get(event)?.size ?? 0
  }

  disconnect(): Promise<void> {
    this.disconnectCount += 1
    return Promise.resolve()
  }

  /** The session ends by itself (the relay closed it). */
  terminate(): void {
    this.emit('sessionterminated', 'closed by the relay')
  }

  subscribeNamespace(prefix: Tuple): ReturnType<DirectoryClient['subscribeNamespace']> {
    this.namespacePrefixes.push(prefix.toUtf8Path())
    const cancel = () => {
      this.cancelCount += 1
      return Promise.resolve()
    }
    const response =
      this.namespaceReply === 'requestError' ? requestError(RequestErrorCode.NotSupported, 'refused') : requestOk()
    return Promise.resolve({ response, cancel })
  }

  /** A NAMESPACE arrives for `prefix`/`suffix`; resolves once what it started has settled. */
  async announce(prefix: string, suffix: string): Promise<void> {
    this.emit('peernamespace', Tuple.fromUtf8Path(prefix), Tuple.fromUtf8Path(suffix))
    await settle()
  }

  /**
   * The real client's `subscribe`, for the directory's check: SUBSCRIBE_OK with request IDs from
   * 1000, or DOES_NOT_EXIST for a `retired` namespace; with `holdChecks`, the test answers.
   */
  subscribe(args: SubscribeOptions): Promise<RequestError | SubscribeResult> {
    const requestId = this.#nextRequestId++
    const { promise, resolve, reject } = Promise.withResolvers<RequestError | SubscribeResult>()
    const answer = (reply: 'ok' | 'error' | Error): void => {
      if (reply instanceof Error) reject(reply)
      else if (reply === 'error') resolve(requestError(RequestErrorCode.DoesNotExist, 'Track does not exist'))
      else resolve(accepted(requestId))
    }
    this.checks.push({ args, answer })
    if (!this.holdChecks) answer(this.retired.has(args.fullTrackName.namespace.toUtf8Path()) ? 'error' : 'ok')
    return promise
  }

  unsubscribe(requestId: bigint | number): Promise<void> {
    this.unsubscribed.push(BigInt(requestId))
    return Promise.resolve()
  }

  /** A NAMESPACE_DONE arrives for `prefix`/`suffix`. */
  withdraw(prefix: string, suffix: string): void {
    this.emit('peernamespacedone', Tuple.fromUtf8Path(prefix), Tuple.fromUtf8Path(suffix))
  }

  subscribeUpdate(args: SubscribeUpdateOptions): Promise<void> {
    this.updates.push(args)
    return Promise.resolve()
  }

  /**
   * The viewer sends a SUBSCRIBE: the request is in flight, its alias not yet known. `forward`
   * sets the FORWARD parameter when given.
   */
  sendSubscribe(requestId: bigint, name: string, namespace: Tuple, priority?: number, forward?: boolean): void {
    const message = {
      kind: 'subscribe',
      requestId,
      fullTrackName: FullTrackName.tryNew(namespace, name),
      parameters: {
        ...(priority !== undefined && { subscriberPriority: priority }),
        ...(forward !== undefined && { forward }),
      },
    } as const
    this.requests.set(requestId, new SubscribeRequest(message))
    this.emit('messagesent', message)
  }

  /** The client handled SUBSCRIBE_OK and recorded the alias; then a data stream of any track opened. */
  accept(requestId: bigint): void {
    this.recordAlias(requestId, requestId + 100n)
    this.dataHeader()
  }

  recordAlias(requestId: bigint, alias: bigint): void {
    this.subscriptionAliasMap.set(requestId, alias)
    this.subscriptions.set(alias, { requestId })
  }

  dataHeader(): void {
    this.emit('dataevent', { kind: 'header', direction: 'in', stream: 'subgroup', streamId: 1, at: 0 })
  }

  /**
   * An incoming subgroup stream opens. Give `track` for a header that names its track, or `alias`
   * for one that is resolved through `subscriptions`.
   */
  header(args: {
    streamId: number
    at: number
    groupId?: bigint
    track?: { namespace: Tuple; name: string }
    alias?: bigint
  }): void {
    this.emit('dataevent', {
      kind: 'header',
      direction: 'in',
      stream: 'subgroup',
      streamId: args.streamId,
      at: args.at,
      groupId: args.groupId ?? 0n,
      ...(args.alias !== undefined && { trackAlias: args.alias }),
      ...(args.track && { fullTrackName: FullTrackName.tryNew(args.track.namespace, args.track.name) }),
    })
  }

  /** An object arrives on an open stream; `locTimestamp` is wall-clock µs. */
  object(args: { streamId: number; at: number; payloadLength: number; locTimestamp?: bigint; groupId?: bigint }): void {
    this.emit('dataevent', {
      kind: 'object',
      direction: 'in',
      streamId: args.streamId,
      at: args.at,
      groupId: args.groupId ?? 0n,
      objectId: 0n,
      payloadLength: args.payloadLength,
      ...(args.locTimestamp !== undefined && { locTimestamp: args.locTimestamp }),
    })
  }

  /** A stream ends. */
  streamEnd(streamId: number, at: number, reason: DataStreamEndEvent['reason'] = 'fin'): void {
    this.emit('dataevent', { kind: 'end', direction: 'in', streamId, at, reason })
  }

  /** The track a stream carries: only a header that names its track is resolved here. */
  trackNameOf(header: DataHeaderEvent): FullTrackName | undefined {
    return header.fullTrackName
  }

  request(requestId: bigint): SubscribeRequest {
    const request = this.requests.get(requestId)
    if (!(request instanceof SubscribeRequest)) throw new Error(`no SUBSCRIBE request ${requestId}`)
    return request
  }

  end(requestId: bigint): void {
    this.requests.delete(requestId)
  }
}

/** Resolves after one macrotask: what pending promises started has settled. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** An accepted SUBSCRIBE that delivers nothing and never ends. */
function accepted(requestId: bigint): SubscribeResult {
  return {
    requestId,
    subscribeOk: { kind: 'subscribeOk', trackAlias: requestId, parameters: {}, trackProperties: [] },
    stream: new ReadableStream(),
    done: new Promise(() => {}),
  }
}

export function cameraTuple(index: number): Tuple {
  return Tuple.fromUtf8Path(`multiview/cam-${index}`)
}

/** A source view with a fixed ladder that records what the app asks of it. */
export class FakeView implements ViewHandle {
  readonly element = document.createElement('multiview-view')
  readonly ladder = [
    { id: 'high', height: 720 },
    { id: 'low', height: 180 },
  ]
  readonly applied: Choice[] = []
  readonly #events = new Emitter<SourceViewEvents>()
  state: SourceState = 'loading'
  client: ViewClient | undefined
  left = false
  destroyed = false

  constructor(readonly sourceId: string) {
    this.element.label = sourceId
  }

  /** How many listeners are on the view now. */
  listeners = 0

  on<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.listeners += 1
    this.#events.on(event, listener)
  }

  off<K extends keyof SourceViewEvents>(event: K, listener: SourceViewEvents[K]): void {
    this.listeners -= 1
    this.#events.off(event, listener)
  }

  /** What `start` returns; a test sets a pending promise for a view that is still starting. */
  started: Promise<void> = Promise.resolve()

  start(): Promise<void> {
    return this.started
  }

  apply(choice: Choice): Promise<void> {
    this.applied.push(choice)
    return Promise.resolve()
  }

  markLeft(): void {
    this.left = true
    this.state = 'left'
  }

  destroy(): Promise<void> {
    this.destroyed = true
    return Promise.resolve()
  }

  /** The view's player connects: it holds `client` and emits it. */
  connect(client: ViewClient): void {
    this.client = client
    this.emitClient(client)
  }

  /** Emits `client` without holding it. */
  emitClient(client: ViewClient): void {
    this.#events.emit('client', client)
  }

  fail(message: string): void {
    this.state = 'error'
    this.#events.emit('state', 'error', message)
  }

  priorityUpdated(requestId: bigint, priority: number): void {
    this.#events.emit('priorityupdate', requestId, priority)
  }

  switched(renditionId: string): void {
    this.#events.emit('rendition', renditionId)
  }
}

/** The motion tokens of styles.css that a `<multiview-player>` reads when it connects. */
export const MOTION_TOKENS: Readonly<Record<string, string>> = {
  '--glide': '0.18s',
  '--ease-out': 'cubic-bezier(0, 0, 0.2, 1)',
}

/**
 * Gives each `<multiview-player>` the {@link MOTION_TOKENS}, as styles.css does: happy-dom loads no
 * stylesheet and inherits no custom property, so the rule selects the player itself. Returns the
 * function that removes the rule (`beforeAll(installMotionTokens)` removes it after the file).
 */
export function installMotionTokens(): () => void {
  const declarations = Object.entries(MOTION_TOKENS).map(([name, value]) => `${name}: ${value};`)
  const style = document.createElement('style')
  style.textContent = `multiview-player { ${declarations.join(' ')} }`
  document.head.append(style)
  return () => style.remove()
}

/**
 * A stand-in for the browser parts of a popover menu that happy-dom lacks: `hidePopover()`,
 * `:popover-open`, the `toggle` event (fired at once; the browser queues it), the
 * `command="toggle-popover"` invoker, and the Escape close request (not when the keydown is
 * cancelled; focus inside the popover goes back to the element focused when it opened). A popover
 * out of the document is closed, as removal hides it without a `toggle` event. Light dismiss on an
 * outside press is not modelled. Returns the function that removes the stand-in.
 */
export function installPopoverShim(): () => void {
  const open = new Set<Element>()
  const focusedAtOpen = new Map<Element, Element | null>()
  const isOpen = (popover: Element): boolean => {
    if (!popover.isConnected) open.delete(popover)
    return open.has(popover)
  }
  const setOpen = (popover: HTMLElement, show: boolean): void => {
    if (isOpen(popover) === show) return
    if (show) {
      focusedAtOpen.set(popover, document.activeElement)
      open.add(popover)
    } else {
      open.delete(popover)
      const previous = focusedAtOpen.get(popover)
      if (popover.contains(document.activeElement) && previous instanceof HTMLElement) previous.focus()
    }
    popover.dispatchEvent(new Event('toggle'))
  }
  const onClick = (event: MouseEvent): void => {
    const invoker = event.target instanceof Element ? event.target.closest('button[commandfor]') : null
    if (event.defaultPrevented || invoker?.getAttribute('command') !== 'toggle-popover') return
    const popover = document.getElementById(invoker.getAttribute('commandfor') ?? '')
    if (popover?.hasAttribute('popover')) setOpen(popover, !isOpen(popover))
  }
  const onKey = (event: KeyboardEvent): void => {
    const top = [...open].filter(isOpen).at(-1)
    if (event.key === 'Escape' && !event.defaultPrevented && top instanceof HTMLElement) setOpen(top, false)
  }

  const original = Object.getOwnPropertyDescriptor(Element.prototype, 'matches')!
  const matches = original.value as Element['matches']
  const setMatches = (value: (this: Element, selectors: string) => boolean): void => {
    Object.defineProperty(Element.prototype, 'matches', { configurable: true, writable: true, value })
  }
  setMatches(function (selectors) {
    return selectors === ':popover-open' ? isOpen(this) : matches.call(this, selectors)
  })
  HTMLElement.prototype.hidePopover = function (this: HTMLElement): void {
    setOpen(this, false)
  }
  document.addEventListener('click', onClick)
  document.addEventListener('keydown', onKey)
  return () => {
    document.removeEventListener('click', onClick)
    document.removeEventListener('keydown', onKey)
    Object.defineProperty(Element.prototype, 'matches', original)
    Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
  }
}
