# Copyright 2026 The MOQtail Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# The multiview web app as static files, served by Caddy on port 80 (plain HTTP: the host's
# edge proxy terminates TLS). Build context: the repository root, with the submodule checked out.
# Dockerfile.dockerignore, next to this file, limits the context to the inputs below.

FROM node:26-trixie-slim AS build
WORKDIR /src

# moqtail-ts first: it changes only when the submodule pin moves.
COPY vendor/moqtail vendor/moqtail
COPY scripts/build-moqtail.sh scripts/
RUN scripts/build-moqtail.sh

COPY package.json package-lock.json tsconfig.common.json ./
COPY apps/web/package.json apps/web/
RUN npm ci

COPY apps/web apps/web
# The default relay of both pages (the RELAY URL field). On Publish, a link cannot change it:
# the page ignores `?relay=`.
ARG RELAY_URL=moqt://relay.moqtail.dev
RUN VITE_RELAY_URL="$RELAY_URL" npm --workspace apps/web run build

FROM caddy:2.10.2
COPY deploy/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/apps/web/dist /srv
