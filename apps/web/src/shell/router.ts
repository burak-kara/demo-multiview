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
import { background } from './background'
import type { HeaderFacts } from './facts'
import { hrefFor, isRoute, type Route, routeOf, titleOf } from './routes'

const LOG = 'shell/router'

/** One page of the app, shown in the page slot; it sets the values of the shell's header bar. */
export interface Page {
  /** Builds the page in `root` and sets every value of `header`. */
  mount(root: HTMLElement, header: HeaderFacts): void
  /** Stops what the page started and empties `root`; from its start, the page no longer writes to the header. */
  unmount(): Promise<void>
}

/**
 * Shows one page at a time and keeps it in step with the URL and the header tabs
 * (`a[data-route]`). Every page gets the same header bar, which the shell rendered once.
 *
 * - Page changes run one after the other: the old page's `unmount` settles before the next page is
 *   made and mounted. A failed unmount is logged and the next page still mounts.
 * - A change to the route already shown (after the changes queued before it) does nothing.
 * - `go` pushes the tab URL (`hrefFor`) before it makes the page, so the page reads that URL;
 *   `popstate` shows the page of the URL the browser went to and pushes nothing.
 * - `reload` makes the page of the current URL again, also when its route is the one shown, so a
 *   caller that replaced the URL gets a page that reads the new one.
 * - The shown tab has `aria-current="page"`; every tab's `href` keeps `session`, `sources` and
 *   `relay`, so a click with a modifier key (new tab or window) opens the same share link.
 */
export class Router {
  readonly #pages: Record<Route, () => Page>
  readonly #root: HTMLElement
  readonly #header: HeaderFacts
  readonly #location: Location
  readonly #history: History
  #route: Route | undefined
  #page: Page | undefined
  /** The last queued page change; never rejects. */
  #queue: Promise<void> = Promise.resolve()

  constructor(
    pages: Record<Route, () => Page>,
    root: HTMLElement,
    header: HeaderFacts,
    location: Location,
    history: History,
  ) {
    this.#pages = pages
    this.#root = root
    this.#header = header
    this.#location = location
    this.#history = history
  }

  /** Shows the page of the current URL, then follows `popstate` and plain left clicks on the tabs. */
  start(): void {
    this.#root.ownerDocument.defaultView?.addEventListener('popstate', () => {
      background(
        LOG,
        this.#enqueue(() => this.#show(routeOf(this.#location.pathname))),
      )
    })
    this.#tabs().forEach((tab) => tab.addEventListener('click', this.#onClick))
    const route = routeOf(this.#location.pathname)
    this.#select(route)
    this.#mount(route)
  }

  /** Pushes the URL of `route` and shows its page; resolves once it is mounted. */
  go(route: Route): Promise<void> {
    return this.#enqueue(async () => {
      if (route === this.#route) return
      this.#history.pushState(null, '', hrefFor(route, this.#location.search))
      await this.#show(route)
    })
  }

  /** Unmounts the shown page and mounts the page of the current URL; resolves once it is mounted. */
  reload(): Promise<void> {
    return this.#enqueue(() => this.#replace(routeOf(this.#location.pathname)))
  }

  #enqueue(change: () => Promise<void>): Promise<void> {
    const previous = this.#queue
    this.#queue = (async () => {
      await previous
      try {
        await change()
      } catch (error) {
        logger.warn(LOG, 'the page did not change', error)
      }
    })()
    return this.#queue
  }

  async #show(route: Route): Promise<void> {
    if (route === this.#route) return
    await this.#replace(route)
  }

  /** Unmounts the shown page, then mounts the page of `route`. */
  async #replace(route: Route): Promise<void> {
    const previous = this.#page
    this.#page = undefined
    this.#select(route)
    try {
      await previous?.unmount()
    } catch (error) {
      logger.warn(LOG, 'the previous page did not unmount cleanly', error)
    }
    this.#mount(route)
  }

  /** Makes `route` the shown one: its tab and the document title change at once, before the old page has left. */
  #select(route: Route): void {
    this.#route = route
    this.#markTabs()
    this.#root.ownerDocument.title = titleOf(route)
  }

  #mount(route: Route): void {
    const page = this.#pages[route]()
    this.#page = page
    page.mount(this.#root, this.#header)
  }

  #markTabs(): void {
    this.#tabs().forEach((tab) => {
      const { route } = tab.dataset
      if (!isRoute(route)) return
      tab.setAttribute('href', hrefFor(route, this.#location.search))
      if (route === this.#route) tab.setAttribute('aria-current', 'page')
      else tab.removeAttribute('aria-current')
    })
  }

  #tabs(): NodeListOf<HTMLAnchorElement> {
    return this.#root.ownerDocument.querySelectorAll<HTMLAnchorElement>('a[data-route]')
  }

  /** A plain left click on a tab; a click with a modifier key keeps the browser's own action. */
  readonly #onClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const route = (event.currentTarget as HTMLAnchorElement).dataset.route
    if (!isRoute(route)) return
    event.preventDefault()
    background(LOG, this.go(route))
  }
}
