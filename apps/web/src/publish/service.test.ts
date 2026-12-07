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
import { afterEach, describe, expect, test, vi } from 'vitest'
import { DEFAULT_RELAY } from '../shell/session'
import type { SourceKind } from './config'
import type { FromWorker, ToWorker } from './protocol'
import { cardsHoldRelay, PublishService } from './service'
import type { StreamCard } from './streams'

/** A stand-in capture track: `end()` fires `ended` as when the visitor stops sharing. */
class FakeTrack extends EventTarget {
  readonly kind = 'video'
  readonly stop = vi.fn()

  end(): void {
    this.dispatchEvent(new Event('ended'))
  }
}

/** A stand-in worker: it records what the page posts, and `reply` posts to the page. */
class FakeWorker extends EventTarget {
  readonly posted: ToWorker[] = []
  readonly transfers: Transferable[][] = []
  readonly terminate = vi.fn()

  postMessage(message: ToWorker, transfer: Transferable[] | StructuredSerializeOptions = []): void {
    this.posted.push(message)
    this.transfers.push(Array.isArray(transfer) ? transfer : (transfer.transfer ?? []))
  }

  reply(message: FromWorker): void {
    this.dispatchEvent(new MessageEvent('message', { data: message }))
  }
}

function stream(track: FakeTrack): MediaStream {
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream
}

function setup(capture: Partial<{ camera: () => Promise<MediaStream>; screen: () => Promise<MediaStream> }> = {}) {
  const workers: FakeWorker[] = []
  const createWorker = vi.fn(() => {
    const made = new FakeWorker()
    workers.push(made)
    return made
  })
  const frames = vi.fn(() => new ReadableStream<VideoFrame>())
  const service = new PublishService({
    session: '3f9a1c02',
    createWorker,
    capture: {
      camera: capture.camera ?? (() => Promise.resolve(stream(new FakeTrack()))),
      screen: capture.screen ?? (() => Promise.resolve(stream(new FakeTrack()))),
      frames,
    },
  })
  return { service, worker: workers[0]!, workers, createWorker, frames }
}

function draft(service: PublishService, channel: string, kind: SourceKind = 'test') {
  const card = service.table.add()!
  service.table.edit(card.id, { kind, channel })
  return card
}

/** Lets the capture promise settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('PublishService', () => {
  afterEach(() => history.replaceState(null, '', '/'))

  test('capture is called before any await', () => {
    let returned = false
    let calledBeforeReturn = false
    const { service } = setup({
      camera: () => {
        calledBeforeReturn = !returned
        return Promise.resolve(stream(new FakeTrack()))
      },
    })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    returned = true
    expect(calledBeforeReturn).toBe(true)
    expect(card.state).toBe('starting')
  })

  test('a camera start posts its frames in the transfer list', async () => {
    const { service, worker, frames } = setup()
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    await settle()
    const readable = frames.mock.results[0]!.value as ReadableStream<VideoFrame>
    expect(worker.posted).toEqual([
      {
        type: 'start',
        id: card.id,
        relayUrl: DEFAULT_RELAY,
        namespace: 'multiview/3f9a1c02/cam',
        label: 'cam',
        kind: 'camera',
        frames: readable,
      },
    ])
    expect(worker.transfers[0]).toEqual([readable])
    expect(service.stream(card.id)).toBeDefined()
  })

  test('a test pattern start posts no frames', () => {
    const { service, worker } = setup()
    const card = draft(service, 'news')
    service.start(card.id)
    expect(worker.posted).toHaveLength(1)
    expect(worker.posted[0]).not.toHaveProperty('frames')
    expect(worker.transfers[0]).toEqual([])
  })

  test('permission refused returns to draft', async () => {
    const refused = new DOMException('Permission denied by system', 'NotAllowedError')
    const { service, worker } = setup({ camera: () => Promise.reject(refused) })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    await settle()
    expect(card.state).toBe('draft')
    expect(card.message).toBe('Permission denied')
    expect(service.table.burnt.has('cam')).toBe(false)
    expect(worker.posted).toEqual([])
  })

  test('screen track ended stops the stream', async () => {
    const track = new FakeTrack()
    const { service, worker } = setup({ screen: () => Promise.resolve(stream(track)) })
    const card = draft(service, 'slides', 'screen')
    service.start(card.id)
    await settle()
    worker.reply({ type: 'live', id: card.id })
    track.end()
    expect(worker.posted.at(-1)).toEqual({ type: 'stop', id: card.id })
    expect(track.stop).toHaveBeenCalled()
    expect(service.stream(card.id)).toBeUndefined()
  })

  test('connection lost stops tracks', async () => {
    const tracks = [new FakeTrack(), new FakeTrack()]
    const { service, worker } = setup({
      camera: () => Promise.resolve(stream(tracks[0]!)),
      screen: () => Promise.resolve(stream(tracks[1]!)),
    })
    const cards = [draft(service, 'cam', 'camera'), draft(service, 'slides', 'screen'), draft(service, 'news')]
    cards.forEach((card) => service.start(card.id))
    await settle()
    cards.forEach((card) => worker.reply({ type: 'live', id: card.id }))
    worker.reply({ type: 'connection-lost', message: 'the relay sent GOAWAY' })
    expect(cards.map((card) => card.state)).toEqual(['stopped', 'stopped', 'stopped'])
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalled())
  })

  test.each(['error', 'messageerror'])(
    'a worker %s ends the starting and live cards and stops their tracks',
    async (type) => {
      const track = new FakeTrack()
      const { service, worker } = setup({ camera: () => Promise.resolve(stream(track)) })
      const cam = draft(service, 'cam', 'camera')
      const news = draft(service, 'news')
      const idle = draft(service, 'idle')
      service.start(cam.id)
      service.start(news.id)
      await settle()
      worker.reply({ type: 'live', id: cam.id })
      worker.dispatchEvent(new Event(type))
      expect([cam, news].map((card) => [card.state, card.message])).toEqual([
        ['stopped', 'The publish worker failed.'],
        ['stopped', 'The publish worker failed.'],
      ])
      expect(idle.state).toBe('draft')
      expect(track.stop).toHaveBeenCalled()
      expect(service.stream(cam.id)).toBeUndefined()
      expect(service.holdsRelay).toBe(false)
    },
  )

  test('a worker error terminates the worker and ends every card; the next start makes a new worker', () => {
    const { service, worker, workers, createWorker } = setup()
    const card = draft(service, 'news')
    service.start(card.id)
    worker.reply({ type: 'live', id: card.id })
    worker.dispatchEvent(new Event('error'))
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(card.state).not.toBe('live')
    expect(createWorker).toHaveBeenCalledTimes(1)
    const next = draft(service, 'quiz')
    service.start(next.id)
    expect(createWorker).toHaveBeenCalledTimes(2)
    expect(workers[1]!.posted).toMatchObject([{ type: 'start', id: next.id }])
    expect(worker.posted).toHaveLength(1)
    // The old worker is no longer listened to
    worker.reply({ type: 'live', id: next.id })
    expect(next.state).toBe('starting')
  })

  test.each(['error', 'messageerror'])('a worker %s makes no new worker until the next start', (type) => {
    const { service, worker, workers, createWorker } = setup()
    worker.dispatchEvent(new Event(type))
    expect(createWorker).toHaveBeenCalledTimes(1)
    const card = draft(service, 'news')
    service.start(card.id)
    expect(createWorker).toHaveBeenCalledTimes(2)
    // A worker that fails to load fails again: no loop of new workers
    workers[1]!.dispatchEvent(new Event(type))
    expect(createWorker).toHaveBeenCalledTimes(2)
    expect(card.message).toBe('The publish worker failed.')
  })

  test('a stop from a change listener while a worker fails posts nothing to it and ends the card', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const { service, worker } = setup()
    const cam = draft(service, 'cam', 'camera')
    service.start(cam.id)
    await settle()
    worker.reply({ type: 'live', id: cam.id })
    // Releasing the capture emits `change` while the card is still live
    service.on('change', () => service.stop(cam.id))
    worker.dispatchEvent(new Event('error'))
    expect(worker.posted.filter((m) => m.type === 'stop')).toEqual([])
    expect(cam).toMatchObject({ state: 'stopped', message: 'The publish worker failed.' })
    expect(error).toHaveBeenCalledWith('publisher/service', 'stop with no publish worker:', cam.id)
    error.mockRestore()
  })

  test('a worker that cannot be made fails the card, asks for no capture, and the next start tries again', () => {
    const camera = vi.fn(() => Promise.resolve(stream(new FakeTrack())))
    const { service, worker, workers, createWorker } = setup({ camera })
    worker.dispatchEvent(new Event('error'))
    createWorker.mockImplementationOnce(() => {
      throw new Error('worker script not found')
    })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    expect(card).toMatchObject({ state: 'draft', message: 'The publish worker could not start.' })
    expect(service.table.burnt.has('cam')).toBe(false)
    expect(camera).not.toHaveBeenCalled()
    expect(service.holdsRelay).toBe(false)
    service.start(card.id)
    expect(createWorker).toHaveBeenCalledTimes(3)
    expect(camera).toHaveBeenCalledTimes(1)
    expect(workers).toHaveLength(2)
  })

  test('a capture that resolves after the card stopped posts nothing', async () => {
    const track = new FakeTrack()
    const { promise, resolve } = Promise.withResolvers<MediaStream>()
    const { service, worker } = setup({ camera: () => promise })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    worker.reply({ type: 'connection-lost', message: 'the relay sent GOAWAY' })
    resolve(stream(track))
    await settle()
    expect(worker.posted).toEqual([])
    expect(track.stop).toHaveBeenCalled()
    expect(service.stream(card.id)).toBeUndefined()
  })

  test('cancelled from the worker returns the starting card to draft and keeps its name', () => {
    const { service, worker } = setup()
    const card = draft(service, 'news')
    service.start(card.id)
    worker.reply({ type: 'cancelled', id: card.id })
    expect(card).toMatchObject({ state: 'draft', message: undefined })
    expect(service.table.burnt.has('news')).toBe(false)
    expect(service.holdsRelay).toBe(false)
  })

  test('the service starts with one draft card', () => {
    const { service } = setup()
    expect(service.table.cards).toMatchObject([{ state: 'draft', kind: 'test', channel: '' }])
  })

  test('a stop before the capture starts returns the card to draft without an error', async () => {
    const { promise } = Promise.withResolvers<MediaStream>()
    const { service } = setup({ camera: () => promise })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    service.stop(card.id)
    expect(card).toMatchObject({ state: 'draft', message: undefined })
    expect(service.holdsRelay).toBe(false)
  })

  test('a granted capture emits change, then capturegranted', async () => {
    const { service } = setup()
    const card = draft(service, 'cam', 'camera')
    const events: string[] = []
    service.on('capturegranted', () => events.push('capturegranted'))
    service.on('change', () => events.push('change'))
    service.start(card.id)
    events.length = 0
    await settle()
    expect(events).toEqual(['change', 'capturegranted'])
  })

  test('cardsHoldRelay is true for a starting or live card only', () => {
    const states = ['draft', 'starting', 'live', 'stopped'] as const
    const holds = states.map((state) => cardsHoldRelay([{ state } as StreamCard]))
    expect(holds).toEqual([false, true, true, false])
  })

  test('stop before the capture resolved returns the card to draft', async () => {
    const track = new FakeTrack()
    const { promise, resolve } = Promise.withResolvers<MediaStream>()
    const { service, worker } = setup({ camera: () => promise })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    service.stop(card.id)
    expect(card.state).toBe('draft')
    expect(service.table.burnt.has('cam')).toBe(false)
    resolve(stream(track))
    await settle()
    expect(worker.posted).toEqual([])
    expect(track.stop).toHaveBeenCalled()
  })

  test('failed and stopped from the worker end the card and its tracks', async () => {
    const tracks = [new FakeTrack(), new FakeTrack()]
    const { service, worker } = setup({
      camera: () => Promise.resolve(stream(tracks[0]!)),
      screen: () => Promise.resolve(stream(tracks[1]!)),
    })
    const cam = draft(service, 'cam', 'camera')
    const slides = draft(service, 'slides', 'screen')
    service.start(cam.id)
    service.start(slides.id)
    await settle()
    worker.reply({ type: 'failed', id: cam.id, message: 'relay refused', announced: false })
    worker.reply({ type: 'live', id: slides.id })
    worker.reply({ type: 'stopped', id: slides.id })
    expect(cam).toMatchObject({ state: 'draft', message: 'relay refused' })
    expect(slides.state).toBe('stopped')
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalled())
  })

  test('stats are emitted per stream', () => {
    const { service, worker } = setup()
    const listener = vi.fn()
    service.on('stats', listener)
    const stats = { fps: 10, dropped: 1, queue: 0 }
    worker.reply({ type: 'stats', id: 4, ...stats })
    expect(listener).toHaveBeenCalledWith(4, stats)
  })

  test('connected while a card is starting or live', () => {
    const { service, worker } = setup()
    const card = draft(service, 'news')
    expect(service.holdsRelay).toBe(false)
    let connectedOnChange: boolean | undefined
    service.on('change', () => (connectedOnChange ??= service.holdsRelay))
    service.start(card.id)
    expect(service.holdsRelay).toBe(true)
    expect(connectedOnChange).toBe(true)
    worker.reply({ type: 'live', id: card.id })
    expect(service.holdsRelay).toBe(true)
    expect(card.state).toBe('live')
  })

  test('relay is editable again after the last stream stops', () => {
    const { service, worker } = setup()
    const cards = [draft(service, 'news'), draft(service, 'quiz')]
    cards.forEach((card) => service.start(card.id))
    cards.forEach((card) => worker.reply({ type: 'live', id: card.id }))
    worker.reply({ type: 'stopped', id: cards[0]!.id })
    expect(service.setRelay('moqt://x')).toBe(false)
    worker.reply({ type: 'stopped', id: cards[1]!.id })
    expect(service.holdsRelay).toBe(false)
    expect(service.setRelay('moqt://x')).toBe(true)
    const next = draft(service, 'sport')
    service.start(next.id)
    expect(worker.posted.at(-1)).toMatchObject({ type: 'start', id: next.id, relayUrl: 'moqt://x' })
  })

  test('relay is editable again after connection lost', () => {
    const { service, worker } = setup()
    const card = draft(service, 'news')
    service.start(card.id)
    worker.reply({ type: 'live', id: card.id })
    worker.reply({ type: 'connection-lost', message: 'the relay sent GOAWAY' })
    expect(service.holdsRelay).toBe(false)
    expect(service.setRelay('moqt://x')).toBe(true)
  })

  test('an ended track after Stop posts no second stop', async () => {
    const track = new FakeTrack()
    const { service, worker } = setup({ camera: () => Promise.resolve(stream(track)) })
    const card = draft(service, 'cam', 'camera')
    service.start(card.id)
    await settle()
    worker.reply({ type: 'live', id: card.id })
    service.stop(card.id)
    track.end()
    expect(worker.posted.filter((m) => m.type === 'stop')).toEqual([{ type: 'stop', id: card.id }])
  })

  test('no capture when beginStart refuses (second camera)', async () => {
    const camera = vi.fn(() => Promise.resolve(stream(new FakeTrack())))
    const { service, worker } = setup({ camera })
    const first = draft(service, 'cam', 'camera')
    const second = draft(service, 'cam-2', 'camera')
    service.start(first.id)
    await settle()
    service.start(second.id)
    await settle()
    expect(camera).toHaveBeenCalledTimes(1)
    expect(second.state).toBe('draft')
    expect(worker.posted).toHaveLength(1)
  })

  test('setRelay leaves the URL unchanged', () => {
    history.replaceState(null, '', '/publish?session=7b20e4d1&sources=a')
    const before = location.href
    const { service } = setup()
    expect(service.setRelay('moqt://x')).toBe(true)
    expect(service.relayUrl).toBe('moqt://x')
    expect(location.href).toBe(before)
  })

  test('setRelay is refused while a card is starting or live', () => {
    const { service, worker } = setup()
    const card = draft(service, 'news')
    service.start(card.id)
    expect(service.setRelay('moqt://x')).toBe(false)
    worker.reply({ type: 'live', id: card.id })
    expect(service.setRelay('moqt://x')).toBe(false)
    expect(service.relayUrl).toBe(DEFAULT_RELAY)
  })

  test('liveChannels lists the live cards in card order', () => {
    const { service, worker } = setup()
    const news = draft(service, 'news')
    const quiz = draft(service, 'quiz')
    draft(service, 'idle')
    service.start(news.id)
    service.start(quiz.id)
    expect(service.liveChannels()).toEqual([])
    worker.reply({ type: 'live', id: quiz.id })
    worker.reply({ type: 'live', id: news.id })
    expect(service.liveChannels()).toEqual(['news', 'quiz'])
    worker.reply({ type: 'stopped', id: news.id })
    expect(service.liveChannels()).toEqual(['quiz'])
  })

  test('onLive reports each channel once when it goes live, until unsubscribed', () => {
    const { service, worker } = setup()
    const news = draft(service, 'news')
    const quiz = draft(service, 'quiz')
    service.start(news.id)
    worker.reply({ type: 'live', id: news.id })
    const listener = vi.fn()
    const unsubscribe = service.onLive(listener)
    // Already live when the listener was added: not reported
    service.start(quiz.id)
    worker.reply({ type: 'live', id: quiz.id })
    worker.reply({ type: 'stats', id: quiz.id, fps: 10, dropped: 0, queue: 0 })
    service.table.add()
    expect(listener.mock.calls).toEqual([['quiz']])
    unsubscribe()
    const late = draft(service, 'late')
    service.start(late.id)
    worker.reply({ type: 'live', id: late.id })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  test('starts on the default relay, whatever ?relay= the page URL holds', () => {
    history.replaceState(null, '', '/publish?relay=moqt%3A%2F%2Fevil%3A4433')
    const { service, worker } = setup()
    expect(service.relayUrl).toBe(DEFAULT_RELAY)
    const card = draft(service, 'news')
    service.start(card.id)
    expect(worker.posted).toMatchObject([{ type: 'start', relayUrl: DEFAULT_RELAY }])
  })
})
