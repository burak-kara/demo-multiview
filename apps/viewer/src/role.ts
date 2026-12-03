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

/** A view is the main view or a tile. */
export type Role = 'main' | 'tile'

/** SUBSCRIBER_PRIORITY per role: lower is more important (MOQT draft-22 §5.1.1). */
export const PRIORITY: Record<Role, number> = { main: 64, tile: 192 }

/** The rendition (track name) each role plays. */
export const RENDITION: Record<Role, 'high' | 'low'> = { main: 'high', tile: 'low' }
