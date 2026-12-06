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

import { WatchPage } from '../watch/page'
import { type Page, Router } from './router'
import { DEFAULT_RELAY, relayOf } from './session'

/** The Publish tab until its page exists: one line of text. */
class PlaceholderPage implements Page {
  #root: HTMLElement | undefined

  mount(root: HTMLElement): void {
    this.#root = root
    const text = document.createElement('p')
    text.className = 'placeholder'
    text.textContent = 'Publish: coming in Task 8'
    root.replaceChildren(text)
  }

  async unmount(): Promise<void> {
    this.#root?.replaceChildren()
    this.#root = undefined
  }
}

const root = document.getElementById('page')
const facts = document.getElementById('page-facts')
if (!root || !facts) throw new Error('#page or #page-facts is missing from the page')

// Each page reads the URL when it is made: the router pushes the tab URL first
new Router(
  {
    watch: () => new WatchPage({ relayUrl: relayOf(location.search, DEFAULT_RELAY), search: location.search }),
    publish: () => new PlaceholderPage(),
  },
  root,
  facts,
  location,
  history,
).start()
