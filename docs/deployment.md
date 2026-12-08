# Deployment

The production stack serves the app as static files. One container (`web`, Caddy on port 80,
plain HTTP) sits on an external Docker network `edge`. A Caddy on the host (the edge) terminates
TLS and proxies the host name to it. The stack runs no relay: the app dials
`moqt://relay.moqtail.dev`, MOQtail's public relay, by default.

| File                                 | Purpose                                                 |
| ------------------------------------ | ------------------------------------------------------- |
| `deploy/web/Dockerfile`              | Builds moqtail-ts and the app; Caddy serves `dist`.     |
| `deploy/web/Dockerfile.dockerignore` | Limits the build context to the build inputs.           |
| `deploy/web/Caddyfile`               | Caddy in the container: assets, page fallback, page URLs, caching. |
| `deploy/compose.prod.yaml`           | The `web` service on network `edge`, with no host port. |
| `deploy/caddy/demo-multiview.caddy`  | Site file for the edge Caddy.                           |

## Requirements

- Docker Engine with Compose v2 and BuildKit (BuildKit reads `Dockerfile.dockerignore`).
- A Caddy on the host that terminates TLS, imports `/srv/edge/sites/*.caddy` and is on the
  external Docker network `edge` (`docker network create edge`, once).
- Inbound TCP 443 (and TCP 80 for the HTTP-01 challenge). The stack needs no UDP port: WebTransport
  goes from the browser to the relay, not to this host.
- A DNS A record (and AAAA if the host has IPv6) for `demo-multiview.burak-kara.dev`. With
  Cloudflare, set it to DNS only (no proxy).

## Start

```sh
git clone --recurse-submodules <this repository> demo-multiview
cd demo-multiview
docker compose -f deploy/compose.prod.yaml up -d --build
sudo cp deploy/caddy/demo-multiview.caddy /srv/edge/sites/
```

Then, in the edge Caddy container, validate before you reload. The edge serves other sites too:
an invalid file makes the reload fail and, at the next restart of the edge, stops all its sites.

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

The edge Caddy log shows a certificate obtained for `demo-multiview.burak-kara.dev`.

## Update

```sh
git pull --recurse-submodules
docker compose -f deploy/compose.prod.yaml up -d --build
```

Copy the site file and reload the edge again only when `deploy/caddy/demo-multiview.caddy`
changed.

## Other relay

The build sets the default relay of both pages (the RELAY URL field). On Publish, a link cannot
change it: the page ignores `?relay=`. To build with another default:

```sh
MULTIVIEW_RELAY_URL=moqt://relay.example:4433 \
  docker compose -f deploy/compose.prod.yaml up -d --build
```

The relay must speak the MOQT draft of the pinned moqtail (draft-22, ALPN `moqt-22`).

## Check

- `docker compose -f deploy/compose.prod.yaml ps`: `web` is running, with no published port.
- `curl -sI https://demo-multiview.burak-kara.dev/` and `/publish`: 200, `text/html`,
  `Cache-Control: no-cache`.
- An `/assets/index-*.js` file named in the page: 200, `Cache-Control: … immutable`.
  `/assets/missing.js`: 404.
- Chrome: on `/publish`, start two streams; open the share link in another tab; both views play
  and a main-view switch works.

## Remove

```sh
docker compose -f deploy/compose.prod.yaml down
sudo rm /srv/edge/sites/demo-multiview.caddy
```

Then validate and reload the edge Caddy, as in Start.

## Limits

- The public relay is shared and has no authentication: anyone can publish to any session id.
  This is a demo, not a service.
- If the public relay moves to another MOQT draft, the demo stops working until the moqtail pin
  moves to that draft.
