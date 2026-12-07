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

import { captureCamera, captureScreen, videoFrames } from '../publish/capture'
import { PublishPage } from '../publish/page'
import { PublishService } from '../publish/service'
import { openDiscovery } from '../watch/discovery'
import { WatchPage } from '../watch/page'
import { background } from './background'
import { renderFacts } from './facts'
import { Router } from './router'
import { mineSearch, newSessionId, watchRelay } from './session'

const LOG = 'shell/main'

const root = document.getElementById('page')
const facts = document.getElementById('page-facts')
if (!root || !facts) throw new Error('#page or #page-facts is missing from the page')
// The shell renders the header bar once; each page sets its values
const header = renderFacts(facts)

// One publish session per page load: its streams outlive a change of tab. It publishes to the
// default relay until the visitor edits the relay field, never to the URL's `?relay=`.
const service = new PublishService({
  session: newSessionId(),
  createWorker: () => new Worker(new URL('../publish/worker.ts', import.meta.url), { type: 'module' }),
  capture: { camera: captureCamera, screen: captureScreen, frames: videoFrames },
})

// Each page reads the URL when it is made: the router pushes the tab URL first
const router = new Router(
  {
    watch: () =>
      new WatchPage({
        relayUrl: watchRelay(location.search, service.session, service.relayUrl),
        search: location.search,
        ownSession: service.session,
        liveChannels: () => service.liveChannels(),
        onLive: (listener) => service.onLive(listener),
        watchMine,
        openDiscovery,
      }),
    publish: () => new PublishPage(service),
  },
  root,
  header,
  location,
  history,
)
router.start()

/** Watch the own session: the URL drops the shared link's session, sources and relay, and Watch is made again. */
function watchMine(): void {
  history.replaceState(history.state, '', `${location.pathname}${mineSearch(location.search)}${location.hash}`)
  background(LOG, router.reload())
}
