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

import { createElement, type IconNode } from 'lucide'

export {
  Camera,
  Check,
  Copy,
  ExternalLink,
  Monitor,
  MoveDiagonal2,
  Play,
  Plus,
  RotateCcw,
  Square,
  Tag,
  Terminal,
  X,
} from 'lucide'

/**
 * The Video.js 10.3.0 default skin's fullscreen icons (Apache-2.0), as the MOQtail player's control
 * bar shows them: filled 18×18 paths.
 */
export const FullscreenEnter: IconNode = [
  [
    'path',
    {
      d: 'M9.57 3.617A1 1 0 0 0 8.646 3H4c-.552 0-1 .449-1 1v4.646a.996.996 0 0 0 1.001 1 1 1 0 0 0 .706-.293l4.647-4.647a1 1 0 0 0 .216-1.089m4.812 4.812a1 1 0 0 0-1.089.217l-4.647 4.647a.998.998 0 0 0 .708 1.706H14c.552 0 1-.449 1-1V9.353a1 1 0 0 0-.618-.924',
    },
  ],
]

export const FullscreenExit: IconNode = [
  [
    'path',
    {
      d: 'M7.883 1.93a.99.99 0 0 0-1.09.217L2.146 6.793A.998.998 0 0 0 2.853 8.5H7.5c.551 0 1-.449 1-1V2.854a1 1 0 0 0-.617-.924m7.263 7.57H10.5c-.551 0-1 .449-1 1v4.646a.996.996 0 0 0 1.001 1.001 1 1 0 0 0 .706-.293l4.646-4.646a.998.998 0 0 0-.707-1.707z',
    },
  ],
]

const VIDEOJS_ICONS: ReadonlySet<IconNode> = new Set([FullscreenEnter, FullscreenExit])

/**
 * An `<svg class="icon">` for a Lucide icon (ISC; the MOQtail apps use Lucide through
 * `react-icons/lu`) or a Video.js icon above. CSS sets its size. It is hidden from assistive
 * technology: its button carries the name.
 */
export function icon(node: IconNode): SVGElement {
  const filled = VIDEOJS_ICONS.has(node) ? { viewBox: '0 0 18 18', fill: 'currentColor', stroke: 'none' } : {}
  return createElement(node, { class: 'icon', 'aria-hidden': 'true', ...filled })
}
