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
import { isValid, type Layout, type Rect } from './grid'

const LOG = 'viewer/layout_store'

/** The storage key of the layout for a namespace prefix. */
export function layoutKey(prefix: string): string {
  return `multiview-layout:${prefix}`
}

/**
 * Saves the rects of `layout` under `key`. The saved rects of other sources stay, so a visit that
 * shows fewer sources keeps the others' places; malformed saved data is replaced. A storage that
 * refuses the read or the write (quota, private mode) is logged, not thrown.
 */
export function saveLayout(storage: Storage, key: string, layout: Layout): void {
  try {
    const saved = parse(storage.getItem(key)) ?? new Map<string, Rect>()
    for (const [id, rect] of layout) saved.set(id, rect)
    storage.setItem(key, JSON.stringify([...saved]))
  } catch (error) {
    logger.warn(LOG, `the layout was not saved under ${key}`, error)
  }
}

/**
 * Restores the layout saved under `key` for exactly the views `ids`.
 *
 * Returns `undefined` (the caller uses the preset) unless every id has a saved rect and the rects
 * are valid. Rects may overlap. Saved ids that are not in `ids` are ignored. Malformed or
 * wrong-shaped data also gives `undefined`, and so does a storage that refuses the read (logged).
 */
export function restoreLayout(storage: Storage, key: string, ids: readonly string[]): Map<string, Rect> | undefined {
  const saved = read(storage, key)
  if (!saved) return undefined
  const layout = new Map<string, Rect>()
  for (const id of ids) {
    const rect = saved.get(id)
    if (!rect || !isValid(rect)) return undefined
    layout.set(id, rect)
  }
  return layout
}

/**
 * The rect saved under `key` for `id`, or `undefined` when there is none, it is not valid, or the
 * storage refuses the read (logged).
 */
export function savedRect(storage: Storage, key: string, id: string): Rect | undefined {
  const rect = read(storage, key)?.get(id)
  return rect && isValid(rect) ? rect : undefined
}

/** The saved `[id, rect][]` under `key`; `undefined` when there is none or the storage refuses the read. */
function read(storage: Storage, key: string): Map<string, Rect> | undefined {
  try {
    return parse(storage.getItem(key))
  } catch (error) {
    logger.warn(LOG, 'the saved layout could not be read', error)
    return undefined
  }
}

function isRect(value: unknown): value is Rect {
  if (typeof value !== 'object' || value === null) return false
  const fields = value as Record<string, unknown>
  return ['x', 'y', 'w', 'h'].every((name) => typeof fields[name] === 'number')
}

/** The saved `[id, rect][]`, or `undefined` when `text` is missing, not JSON or of the wrong shape. */
function parse(text: string | null): Map<string, Rect> | undefined {
  if (text === null) return undefined
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!Array.isArray(data)) return undefined
  const saved = new Map<string, Rect>()
  for (const entry of data as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return undefined
    const [id, rect] = entry as [unknown, unknown]
    if (typeof id !== 'string' || !isRect(rect)) return undefined
    saved.set(id, { x: rect.x, y: rect.y, w: rect.w, h: rect.h })
  }
  return saved
}
