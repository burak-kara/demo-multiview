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

import { DEFAULT_CODEC, DEFAULT_SOURCE_NAMES, parseSourceNames, type CodecChoice } from './config'
import { newSessionId } from '../shell/session'
import type { FromWorker, ToWorker } from './protocol'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const form = $<HTMLFormElement>('form')
const relay = $<HTMLInputElement>('relay')
const sources = $<HTMLInputElement>('sources')
const codec = $<HTMLSelectElement>('codec')
const startButton = $<HTMLButtonElement>('start')
const stopButton = $<HTMLButtonElement>('stop')
const status = $<HTMLOutputElement>('status')
const stats = $<HTMLOutputElement>('stats')
const shareLink = $<HTMLAnchorElement>('share-link')

sources.value = DEFAULT_SOURCE_NAMES.join(', ')
codec.value = DEFAULT_CODEC

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
const send = (message: ToWorker) => worker.postMessage(message)

const showError = (text: string) => {
  status.className = 'error'
  status.textContent = `error: ${text}`
}

worker.onmessage = (event: MessageEvent<FromWorker>) => {
  const message = event.data
  switch (message.type) {
    case 'status':
      status.className = ''
      status.textContent = message.text
      break
    case 'error':
      showError(message.message)
      break
    case 'stats':
      stats.textContent =
        `frames encoded  ${message.framesEncoded}\n` +
        `encode queue    ${message.encodeQueue}\n` +
        `dropped ticks   ${message.droppedFrames}`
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
  send({ type: 'start', relayUrl: relay.value, session, names: parsed.names, codec: codec.value as CodecChoice })
  startButton.disabled = true
  stopButton.disabled = false
}

stopButton.onclick = () => {
  send({ type: 'stop' })
  startButton.disabled = false
  stopButton.disabled = true
}
