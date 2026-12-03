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

import type { CatalogJson } from 'moqtail/player'
import { CODEC_STRING, FRAMERATE, RENDITIONS, type CameraSpec, type CodecChoice } from './config'

/** The init data entry for the WebCodecs `description`, read from each keyframe's VideoConfig. */
export const VIDEO_CONFIG_INIT_ID = 'vcfg'

/** LOC VideoConfig property type (draft-ietf-moq-loc), in hex as MSF 5.1.7 writes it. */
const VIDEO_CONFIG_PROPERTY = '0d'

/**
 * The MSF-01 catalog of one camera: its renditions as LOC video tracks in one render group and
 * one alternate group. Tracks have no `namespace`, so they inherit the catalog track's.
 */
export function buildCatalog(camera: CameraSpec, codec: CodecChoice): CatalogJson {
  return {
    version: 'draft-01',
    generatedAt: Date.now(),
    tracks: RENDITIONS.map((r) => ({
      name: r.name,
      packaging: 'loc',
      role: 'video',
      isLive: true,
      label: camera.label,
      renderGroup: 1,
      altGroup: 1,
      initRef: VIDEO_CONFIG_INIT_ID,
      codec: CODEC_STRING[codec],
      width: r.width,
      height: r.height,
      bitrate: r.bitrate,
      framerate: FRAMERATE,
    })),
    initDataList: [{ id: VIDEO_CONFIG_INIT_ID, type: 'object-property', data: VIDEO_CONFIG_PROPERTY }],
  }
}
