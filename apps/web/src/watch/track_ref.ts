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

import { SubscribeRequest, type MOQtailRequest } from 'moqtail/client'
import type { FullTrackName, MessageParameters } from 'moqtail/model'
import { logger } from 'moqtail/util'

const LOG = 'viewer/track'
const decoder = new TextDecoder()

/** A track as the timeline and the wire log name it: a source and a track of the namespace prefix. */
export interface TrackRef {
  sourceId: string
  track: string
}

/** The source and track of a full track name, or `undefined` outside `prefix` (a `Tuple.toUtf8Path()`, such as `/multiview/<session>`). */
export function trackOf(prefix: string, { namespace, name }: FullTrackName): TrackRef | undefined {
  const path = namespace.toUtf8Path()
  if (!path.startsWith(`${prefix}/`)) {
    logger.debug(LOG, `track outside ${prefix}: ${path}`)
    return undefined
  }
  return { sourceId: path.slice(prefix.length + 1), track: decoder.decode(name) }
}

/** The track of the SUBSCRIBE request `id`, or `undefined` for another kind of request, an unknown one, or a track outside `prefix`. */
export function requestTrack(
  requests: ReadonlyMap<bigint, MOQtailRequest>,
  prefix: string,
  id: bigint,
): TrackRef | undefined {
  const request = requests.get(id)
  return request instanceof SubscribeRequest ? trackOf(prefix, request.fullTrackName) : undefined
}

/**
 * Whether a SUBSCRIBE was sent paused (FORWARD 0): a paused subscription gets no Objects (moqt-22
 * §3.1.1), and the viewer never resumes one, so it has no timeline lane.
 */
export function paused(parameters: MessageParameters): boolean {
  return parameters.forward === false
}
