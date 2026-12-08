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

import { Window } from 'happy-dom'
import { expect, test } from 'vitest'
import type { HeaderFacts } from './facts'
import { type Page, Router } from './router'
import type { Route } from './routes'

/** A page that records its calls in `calls`; its unmount waits for `release` when one is set. */
class FakePage implements Page {
  release: Promise<void> | undefined
  /** The header `mount` was given. */
  header: HeaderFacts | undefined

  constructor(
    readonly route: Route,
    readonly calls: string[],
    /** The URL the factory saw when it made this page. */
    readonly url: string,
  ) {}

  mount(root: HTMLElement, header: HeaderFacts): void {
    this.calls.push(`mount ${this.route}`)
    this.header = header
    root.replaceChildren(this.route)
  }

  async unmount(): Promise<void> {
    this.calls.push(`unmount ${this.route}`)
    await this.release
    this.calls.push(`unmounted ${this.route}`)
  }
}

/** A router on its own window at `path` (so no listener of another test's router runs), with recording pages. */
function rig(path: string) {
  const win = new Window({ url: `http://127.0.0.1:5173${path}` }) as unknown as typeof globalThis
  const { document, location, history } = win
  document.body.innerHTML = `
    <nav><a href="/" data-route="watch">Watch</a><a href="/publish" data-route="publish">Publish</a></nav>
    <main id="root"></main>`
  const root = document.getElementById('root')!
  const header: HeaderFacts = { setSession() {}, setRelay() {}, setSessions() {} }
  const calls: string[] = []
  const made: FakePage[] = []
  const factory = (route: Route) => () => {
    const page = new FakePage(route, calls, `${location.pathname}${location.search}`)
    made.push(page)
    return page
  }
  const router = new Router({ watch: factory('watch'), publish: factory('publish') }, root, header, location, history)
  const tab = (route: Route) => document.querySelector<HTMLAnchorElement>(`a[data-route="${route}"]`)!
  return { win, router, root, header, calls, made, tab }
}

/** Lets queued page changes run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

test('start mounts the page of the path and marks its tab', () => {
  const { router, calls, made, header, tab } = rig('/publish?session=3f9a1c02&sources=a')
  router.start()
  expect(calls).toEqual(['mount publish'])
  expect(made[0]!.header).toBe(header)
  expect(tab('publish').getAttribute('aria-current')).toBe('page')
  expect(tab('watch').hasAttribute('aria-current')).toBe(false)
})

test('go unmounts the old page before it mounts the next, and pushes the tab URL', async () => {
  const { win, router, calls, made } = rig('/?session=3f9a1c02&sources=cam-1')
  router.start()
  let release!: () => void
  made[0]!.release = new Promise<void>((resolve) => (release = resolve))

  const going = router.go('publish')
  await settle()
  expect(calls).toEqual(['mount watch', 'unmount watch'])
  release()
  await going
  expect(calls).toEqual(['mount watch', 'unmount watch', 'unmounted watch', 'mount publish'])
  expect(made[1]!.header).toBe(made[0]!.header)
  expect(`${win.location.pathname}${win.location.search}`).toBe('/publish?session=3f9a1c02&sources=cam-1')
  // The factory runs after the push: the new page reads the new URL
  expect(made[1]!.url).toBe('/publish?session=3f9a1c02&sources=cam-1')
})

test('go to the route already shown does nothing', async () => {
  const { win, router, calls } = rig('/')
  router.start()
  await router.go('publish')
  const length = win.history.length
  await router.go('publish')
  expect(calls).toEqual(['mount watch', 'unmount watch', 'unmounted watch', 'mount publish'])
  expect(win.history.length).toBe(length)
})

test('a second go during an unmount is not lost', async () => {
  const { win, router, calls, root } = rig('/')
  router.start()
  const first = router.go('publish')
  await router.go('watch')
  await first
  expect(calls.filter((call) => call.startsWith('mount'))).toEqual(['mount watch', 'mount publish', 'mount watch'])
  expect(root.textContent).toBe('watch')
  expect(win.location.pathname).toBe('/')
})

test('popstate shows the page of the new path without pushing', async () => {
  const { win, router, calls, root } = rig('/publish')
  router.start()
  win.history.replaceState(null, '', '/?session=3f9a1c02')
  const length = win.history.length
  win.dispatchEvent(new win.PopStateEvent('popstate'))
  await settle()
  expect(calls).toEqual(['mount publish', 'unmount publish', 'unmounted publish', 'mount watch'])
  expect(root.textContent).toBe('watch')
  expect(win.history.length).toBe(length)
})

test('aria-current and the tab URLs follow the page', async () => {
  const { router, tab } = rig('/?session=3f9a1c02&relay=moqt%3A%2F%2Fr&sources=a&x=1')
  router.start()
  expect(tab('publish').getAttribute('href')).toBe('/publish?session=3f9a1c02&sources=a&relay=moqt%3A%2F%2Fr')
  await router.go('publish')
  expect(tab('publish').getAttribute('aria-current')).toBe('page')
  expect(tab('watch').hasAttribute('aria-current')).toBe(false)
  expect(tab('watch').getAttribute('href')).toBe('/?session=3f9a1c02&sources=a&relay=moqt%3A%2F%2Fr')
})

test('the document title names the shown page', async () => {
  const { win, router } = rig('/publish')
  router.start()
  expect(win.document.title).toBe('Publish · MOQtail multiview')
  await router.go('watch')
  expect(win.document.title).toBe('Watch · MOQtail multiview')
  win.history.replaceState(null, '', '/publish')
  win.dispatchEvent(new win.PopStateEvent('popstate'))
  await settle()
  expect(win.document.title).toBe('Publish · MOQtail multiview')
})

test('a plain left click on a tab changes the page; a click with a modifier key does not', async () => {
  const { win, router, calls, tab } = rig('/')
  router.start()
  const modified = new win.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true })
  tab('publish').dispatchEvent(modified)
  await settle()
  expect(modified.defaultPrevented).toBe(false)
  expect(calls).toEqual(['mount watch'])

  const plain = new win.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
  tab('publish').dispatchEvent(plain)
  await settle()
  expect(plain.defaultPrevented).toBe(true)
  expect(calls).toEqual(['mount watch', 'unmount watch', 'unmounted watch', 'mount publish'])
})

test('a failed unmount is logged and the next page still mounts', async () => {
  const { router, calls, made } = rig('/')
  router.start()
  const stuck = Promise.reject(new Error('stuck'))
  // Handled here so the rejection is not reported before the unmount awaits it
  stuck.catch(() => {})
  made[0]!.release = stuck
  await router.go('publish')
  expect(calls.at(-1)).toBe('mount publish')
})

test('reload unmounts and mounts the current page once each, and the tab URLs follow the URL', async () => {
  const { win, router, calls, made, tab } = rig('/?session=7b20e4d1&sources=news')
  router.start()
  const length = win.history.length
  win.history.replaceState(null, '', '/')
  await router.reload()
  expect(calls).toEqual(['mount watch', 'unmount watch', 'unmounted watch', 'mount watch'])
  expect(made[1]!.url).toBe('/')
  expect(tab('publish').getAttribute('href')).toBe('/publish')
  expect(tab('watch').getAttribute('aria-current')).toBe('page')
  expect(win.history.length).toBe(length)
})
