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

import type { DataHeaderEvent, DataObjectEvent, DataStreamEndEvent } from 'moqtail/client'
import type { Tier } from './ladder'

/** One data stream (one group's subgroup) as a bar. Times are `performance.now()` ms. */
export interface Bar {
  streamId: number
  group: bigint
  start: number
  /** Unset while the stream is open. */
  end?: number
  objects: number
  bytes: number
  /** Delay above the session baseline (ms) of the first and the last object that had a timestamp. */
  firstDelay?: number | undefined
  lastDelay?: number | undefined
}

/** A control event on a lane. */
export interface Marker {
  at: number
  label: string
}

/** One subscribed track. */
export interface Lane {
  key: string
  sourceId: string
  track: string
  /** 0 is the highest rendition. */
  rank?: number | undefined
  /** The rendition's place in its ladder; colours the lane's bars. */
  tier?: Tier | undefined
  /** The SUBSCRIBER_PRIORITY now in force on the subscription. */
  priority?: number | undefined
  bars: Bar[]
  /** Delay above the session baseline (ms) per object. */
  delays: { at: number; delay: number }[]
  markers: Marker[]
  /** When the subscription ended (PUBLISH_DONE or the viewer's own note). */
  endedAt?: number | undefined
}

/** How far back the timeline reaches (ms): the model's default window, and the canvas's. */
export const TIMELINE_WINDOW_MS = 20_000

export interface TimelineOptions {
  /** How far back bars, delays and markers reach (ms). */
  windowMs?: number
  /** How long a lane stays after its subscription ended or its data stopped (ms); by default one window, so its last data has scrolled out when it goes. */
  lingerMs?: number
  /** `performance.timeOrigin`: turns an event's `at` into wall-clock ms. */
  timeOrigin: number
}

/** A bar and the raw delays it was built from; the baseline is taken off when read. */
interface RawBar {
  bar: Bar
  firstRaw?: number
  lastRaw?: number
}

interface RawLane {
  key: string
  sourceId: string
  track: string
  rank?: number
  tier?: Tier
  priority?: number
  bars: RawBar[]
  delays: { at: number; raw: number }[]
  markers: Marker[]
  endedAt?: number | undefined
  /** The time of the latest data, or of the lane's creation. */
  lastData: number
}

/**
 * The data timeline as data: lanes of bars, delay points and markers, built from the client's
 * data events. It owns no clock: callers pass `now` (`performance.now()` ms) when they read.
 *
 * The delay of an object is its arrival time minus its LOC capture time (wall-clock µs). The two
 * clocks may differ, so a lane shows the delay above the smallest delay seen in the session
 * (`baseline`), across all lanes.
 */
export class TimelineModel {
  readonly #windowMs: number
  readonly #lingerMs: number
  readonly #timeOrigin: number
  readonly #lanes = new Map<string, RawLane>()
  /** Open streams by stream id. */
  readonly #streams = new Map<number, { lane: RawLane; bar: RawBar }>()
  #baseline: number | undefined

  constructor({ windowMs = TIMELINE_WINDOW_MS, lingerMs = TIMELINE_WINDOW_MS, timeOrigin }: TimelineOptions) {
    this.#windowMs = windowMs
    this.#lingerMs = lingerMs
    this.#timeOrigin = timeOrigin
  }

  /** The smallest raw delay seen in the session (ms), or `undefined` before the first one. */
  get baseline(): number | undefined {
    return this.#baseline
  }

  /** A subgroup stream opened. `track` is `undefined` when the stream's track is unknown: it is then ignored. */
  header(event: DataHeaderEvent, track: { sourceId: string; track: string } | undefined): void {
    if (event.stream !== 'subgroup' || !track) return
    const lane = this.#lane(track.sourceId, track.track, event.at)
    lane.endedAt = undefined
    lane.lastData = Math.max(lane.lastData, event.at)
    const bar: RawBar = {
      bar: { streamId: event.streamId, group: event.groupId ?? 0n, start: event.at, objects: 0, bytes: 0 },
    }
    lane.bars.push(bar)
    this.#streams.set(event.streamId, { lane, bar })
  }

  /** An object arrived on a stream; one of an unknown stream is ignored. */
  object(event: DataObjectEvent): void {
    const stream = this.#streams.get(event.streamId)
    if (!stream) return
    const { lane, bar } = stream
    lane.lastData = Math.max(lane.lastData, event.at)
    bar.bar.objects += 1
    bar.bar.bytes += event.payloadLength
    if (event.locTimestamp === undefined) return

    const raw = this.#timeOrigin + event.at - Number(event.locTimestamp) / 1000
    this.#baseline = this.#baseline === undefined ? raw : Math.min(this.#baseline, raw)
    bar.firstRaw ??= raw
    bar.lastRaw = raw
    lane.delays.push({ at: event.at, raw })
  }

  /** A stream ended; the bar closes. */
  end(event: DataStreamEndEvent): void {
    const stream = this.#streams.get(event.streamId)
    if (!stream) return
    this.#streams.delete(event.streamId)
    stream.bar.bar.end = event.at
    stream.lane.lastData = Math.max(stream.lane.lastData, event.at)
  }

  /** Puts a marker on a lane, which it creates when it is new. */
  marker(sourceId: string, track: string, at: number, label: string): void {
    this.#lane(sourceId, track, at).markers.push({ at, label })
  }

  /**
   * The subscription of a lane ended at `at`. The first end stands until new data revives the
   * lane, so a later report of the same end does not move it. Does nothing for an unknown lane.
   * Returns false when the lane had ended already or does not exist.
   */
  ended(sourceId: string, track: string, at: number): boolean {
    const lane = this.#lanes.get(laneKey(sourceId, track))
    if (!lane) return false
    if (lane.endedAt !== undefined) return false
    lane.endedAt = at
    return true
  }

  /**
   * Sets what the lane label and colour show: rendition rank and tier, subscriber priority. Does
   * nothing for a track with no lane: it would show a lane with no data. The owner describes a
   * lane when it appears, see `TimelineFeed`'s `onTrack`.
   */
  describe(sourceId: string, track: string, info: { rank?: number; tier?: Tier; priority?: number }): void {
    const lane = this.#lanes.get(laneKey(sourceId, track))
    if (!lane) return
    if (info.rank !== undefined) lane.rank = info.rank
    if (info.tier !== undefined) lane.tier = info.tier
    if (info.priority !== undefined) lane.priority = info.priority
  }

  /**
   * The lanes to draw at `now`, ordered by source id, then rank (highest rendition first). Drops
   * what fell out of the window, and each lane whose end or last data is older than the linger.
   */
  lanes(now: number): Lane[] {
    this.#prune(now)
    const baseline = this.#baseline ?? 0
    return [...this.#lanes.values()].sort(compareLanes).map((lane) => ({
      key: lane.key,
      sourceId: lane.sourceId,
      track: lane.track,
      rank: lane.rank,
      tier: lane.tier,
      priority: lane.priority,
      bars: lane.bars.map(({ bar, firstRaw, lastRaw }) => ({
        ...bar,
        firstDelay: firstRaw === undefined ? undefined : firstRaw - baseline,
        lastDelay: lastRaw === undefined ? undefined : lastRaw - baseline,
      })),
      delays: lane.delays.map(({ at, raw }) => ({ at, delay: raw - baseline })),
      markers: [...lane.markers],
      endedAt: lane.endedAt,
    }))
  }

  #lane(sourceId: string, track: string, at: number): RawLane {
    const key = laneKey(sourceId, track)
    let lane = this.#lanes.get(key)
    if (!lane) {
      lane = { key, sourceId, track, bars: [], delays: [], markers: [], lastData: at }
      this.#lanes.set(key, lane)
    }
    return lane
  }

  #prune(now: number): void {
    const cutoff = now - this.#windowMs
    for (const [key, lane] of this.#lanes) {
      if ((lane.endedAt ?? lane.lastData) + this.#lingerMs < now) {
        this.#lanes.delete(key)
        for (const [streamId, stream] of this.#streams) if (stream.lane === lane) this.#streams.delete(streamId)
        continue
      }
      lane.bars = lane.bars.filter(({ bar }) => bar.end === undefined || bar.end >= cutoff)
      lane.delays = lane.delays.filter(({ at }) => at >= cutoff)
      lane.markers = lane.markers.filter(({ at }) => at >= cutoff)
    }
  }
}

function laneKey(sourceId: string, track: string): string {
  return `${sourceId}/${track}`
}

function compareLanes(a: RawLane, b: RawLane): number {
  if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? -1 : 1
  const rankA = a.rank ?? Infinity
  const rankB = b.rank ?? Infinity
  if (rankA !== rankB) return rankA < rankB ? -1 : 1
  return a.track < b.track ? -1 : a.track > b.track ? 1 : 0
}
