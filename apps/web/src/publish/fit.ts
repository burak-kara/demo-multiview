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

import type { SourceKind } from './config'

/** `cover` fills the canvas and crops the source; `contain` shows all of it, with bars. */
export type FitMode = 'cover' | 'contain'

/** The source rect (`s*`) drawn into the canvas rect (`d*`), as `drawImage` takes them. */
export interface FitRect {
  sx: number
  sy: number
  sw: number
  sh: number
  dx: number
  dy: number
  dw: number
  dh: number
}

/** Camera frames are centre-cropped to 16:9; screen frames are letterboxed, so no content is cut. */
export const FIT: Record<SourceKind, FitMode> = { camera: 'cover', screen: 'contain', test: 'cover' }

/** Where a `srcW`×`srcH` frame goes on a `dstW`×`dstH` canvas, centred. */
export function fitRect(srcW: number, srcH: number, dstW: number, dstH: number, mode: FitMode): FitRect {
  // Cross-multiplied, so equal aspect ratios compare equal without rounding
  const srcWider = srcW * dstH > dstW * srcH
  if (mode === 'cover') {
    const sw = srcWider ? (srcH * dstW) / dstH : srcW
    const sh = srcWider ? srcH : (srcW * dstH) / dstW
    return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh, dx: 0, dy: 0, dw: dstW, dh: dstH }
  }
  const dw = srcWider ? dstW : (srcW * dstH) / srcH
  const dh = srcWider ? (srcH * dstW) / srcW : dstH
  return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: (dstW - dw) / 2, dy: (dstH - dh) / 2, dw, dh }
}
