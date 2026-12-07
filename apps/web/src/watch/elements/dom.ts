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

import type { IconNode } from 'lucide'
import type { Rect } from '../grid'
import { icon } from '../../shell/icons'

// The DOM helpers that the player, its control bar and its drag controller share.

/** A new `tag` element with `className` and, when given, `text`. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** An icon-only button, as in the MOQtail player's control bar: `label` names it and is its tooltip. */
export function iconButton(className: string, label: string, node: IconNode): HTMLButtonElement {
  const button = element('button', className)
  button.type = 'button'
  button.setAttribute('aria-label', label)
  button.title = label
  button.append(icon(node))
  return button
}

/** The box in grid cells as unitless custom properties; the CSS turns them into a position it can animate. */
export const setBox = (target: HTMLElement, { x, y, w, h }: Rect): void => {
  for (const [property, value] of [
    ['--x', x],
    ['--y', y],
    ['--w', w],
    ['--h', h],
  ] as const) {
    target.style.setProperty(property, String(value))
  }
}
