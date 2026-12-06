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

import { parseSourceNames } from './config'
import { newSessionId, streamNamespace } from '../shell/session'
import type { FromWorker, ToWorker } from './protocol'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const form = $<HTMLFormElement>('form')
const relay = $<HTMLInputElement>('relay')
const sources = $<HTMLInputElement>('sources')
const startButton = $<HTMLButtonElement>('start')
const stopButton = $<HTMLButtonElement>('stop')
const status = $<HTMLOutputElement>('status')
const list = $<HTMLUListElement>('streams')
const shareLink = $<HTMLAnchorElement>('share-link')

sources.value = 'cam-1, cam-2, cam-3, cam-4, cam-5'

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
const send = (message: ToWorker) => worker.postMessage(message)

/** One started stream: its state, its stats and its own Stop button. */
interface Row {
  state: HTMLSpanElement
  stats: HTMLSpanElement
  stop: HTMLButtonElement
}

const rows = new Map<number, Row>()
let nextId = 1

const showError = (text: string) => {
  status.className = 'error'
  status.textContent = `error: ${text}`
}

/** Ends a row: its Stop button goes, and the page can start again once no row is running. */
function endRow(id: number, text: string): void {
  const row = rows.get(id)
  if (!row) return
  row.state.textContent = text
  row.stop.disabled = true
  rows.delete(id)
  if (rows.size === 0) {
    startButton.disabled = false
    stopButton.disabled = true
  }
}

function addRow(id: number, name: string): void {
  const item = document.createElement('li')
  const label = document.createElement('b')
  label.textContent = name
  const state = document.createElement('span')
  state.textContent = ' starting '
  const stats = document.createElement('span')
  const stop = document.createElement('button')
  stop.id = `stop-${name}`
  stop.textContent = 'Stop'
  stop.onclick = () => send({ type: 'stop', id })
  item.append(label, state, stats, ' ', stop)
  list.append(item)
  rows.set(id, { state, stats, stop })
}

worker.onmessage = (event: MessageEvent<FromWorker>) => {
  const message = event.data
  switch (message.type) {
    case 'live': {
      const row = rows.get(message.id)
      if (row) row.state.textContent = ' live '
      break
    }
    case 'stopped':
      endRow(message.id, ' stopped ')
      break
    case 'failed':
      endRow(message.id, ` failed${message.announced ? ' after announce' : ''}: ${message.message} `)
      break
    case 'stats': {
      const row = rows.get(message.id)
      if (row) row.stats.textContent = `${message.fps} fps, ${message.dropped} dropped, queue ${message.queue}`
      break
    }
    case 'connection-lost':
      showError(`connection lost: ${message.message}`)
      ;[...rows.keys()].forEach((id) => endRow(id, ' connection lost '))
      break
  }
}

form.onsubmit = (event) => {
  event.preventDefault()
  const parsed = parseSourceNames(sources.value)
  if (!parsed.ok) {
    showError(parsed.error)
    return
  }
  const session = newSessionId()
  const href = `/?session=${session}`
  shareLink.href = href
  shareLink.textContent = `${location.origin}${href}`
  shareLink.hidden = false
  status.className = ''
  status.textContent = `publishing session ${session}`
  list.replaceChildren()
  parsed.names.forEach((name, i) => {
    const id = nextId++
    addRow(id, name)
    send({
      type: 'start',
      id,
      relayUrl: relay.value,
      namespace: streamNamespace(session, name),
      label: name,
      index: i + 1,
      kind: 'test',
    })
  })
  startButton.disabled = true
  stopButton.disabled = false
}

stopButton.onclick = () => [...rows.keys()].forEach((id) => send({ type: 'stop', id }))
