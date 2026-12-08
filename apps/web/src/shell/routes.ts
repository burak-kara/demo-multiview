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

import { SHARE_PARAMS } from './session'

/** A page of the app: `/` is Watch, `/publish` is Publish. */
export type Route = 'watch' | 'publish'

const PATHS: Record<Route, string> = { watch: '/', publish: '/publish' }

const NAMES: Record<Route, string> = { watch: 'Watch', publish: 'Publish' }

export function isRoute(value: string | undefined): value is Route {
  return value === 'watch' || value === 'publish'
}

/** `/publish` and `/publish/` are Publish; any other path is Watch. */
export function routeOf(pathname: string): Route {
  return pathname === '/publish' || pathname === '/publish/' ? 'publish' : 'watch'
}

/** The document title of `route`: the page first, so a narrow browser tab still shows it. */
export function titleOf(route: Route): string {
  return `${NAMES[route]} · MOQtail multiview`
}

/** The URL of `route` with only the `session`, `sources` and `relay` parameters of `search`. */
export function hrefFor(route: Route, search: string): string {
  const params = new URLSearchParams(search)
  const kept = SHARE_PARAMS.flatMap((name): [string, string][] => {
    const value = params.get(name)
    return value === null ? [] : [[name, value]]
  })
  const query = new URLSearchParams(kept).toString()
  return query === '' ? PATHS[route] : `${PATHS[route]}?${query}`
}
