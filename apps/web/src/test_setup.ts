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

// Test setup: styles.css is not loaded, and happy-dom does not inherit custom properties. The two
// motion tokens are set on `:root` here, and a computed style reads a custom property from `:root`
// when the element has none, as a browser inherits it.
const original = window.getComputedStyle.bind(window)

window.getComputedStyle = (element, pseudo) => {
  const style = original(element, pseudo)
  const own = style.getPropertyValue.bind(style)
  style.getPropertyValue = (name) =>
    own(name) || (name.startsWith('--') ? original(document.documentElement).getPropertyValue(name) : '')
  return style
}

document.documentElement.style.setProperty('--glide', '0.18s')
document.documentElement.style.setProperty('--ease-out', 'cubic-bezier(0, 0, 0.2, 1)')
