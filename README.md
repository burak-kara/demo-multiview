# MOQtail multiview demo

A publisher sends several camera tracks over MOQT, and a viewer shows them as a multiview player
on one WebTransport session. It uses MOQT draft-22, MSF-01 with CMSF-01, and LOC packaging, with
[MOQtail](https://github.com/moqtail/moqtail) as the client library and relay. SWITCH_FROM is not
in draft-22: it comes from draft-ugur-moq-fast-switching-01 (moq-transport PRs #1674 and #1675).

## Features

- **One session for all views.** Up to six views share one MOQT session to the relay.
- **Views on a grid.** Move, resize and overlap views with the pointer or the keyboard; the
  layout is saved for each source.
- **View size sets rendition and priority.** A larger view gets a higher rendition and a higher
  SUBSCRIBER_PRIORITY. A rendition change is a SUBSCRIBE with SWITCH_FROM.
- **Discovery.** SUBSCRIBE_NAMESPACE finds the channels of a session, a paused SUBSCRIBE checks
  that each one is live, and "+" adds them as views.
- **Data timeline and wire log.** Each track's streams, objects and delays, and each control
  message of the session.
- **Publish page.** Up to six streams from a test pattern, a camera or a screen share, with a
  share link for viewers.

## Run

Requirements: Node.js 24, npm, Rust (cargo), [mkcert](https://github.com/FiloSottile/mkcert),
and Chrome with `chrome://flags/#webtransport-developer-mode` enabled.

```sh
git submodule update --init vendor/moqtail
npm run build:moqtail   # builds the moqtail-ts library from the submodule
npm install
npm run certs           # local TLS certificate for the relay (once)
npm run relay           # relay on 127.0.0.1:4433; stop with: npm run relay -- stop
npm run dev             # app on http://localhost:5173
```

Use `127.0.0.1` in relay URLs, not `localhost`: on macOS `localhost` resolves to `::1` first, and
the relay listens on IPv4 only.

## Use

The app has two tabs: Watch at `/` and Publish at `/publish`.

1. On Publish, give a stream a channel name, pick a source and press Go Live.
2. Switch to the Watch tab. New streams join the layout by themselves until you change the
   layout; after that, add them with "+".
3. Or open the share link (`/?session=<id>`) in another tab or browser, and add views with "+".

Watch URL parameters:

| Parameter                 | Meaning                                                        |
| ------------------------- | -------------------------------------------------------------- |
| `?session=<id>`           | Session to follow. Default: this page's own session.           |
| `?sources=cam,slides`     | One to six channels of that session to show at once. Optional. |
| `?relay=moqt://host:port` | Relay of a shared session. Default: the relay of the build.    |

Publish, and Watch on the page's own session, ignore `?relay=`: they use the RELAY URL field.
The relay of the build is `moqt://127.0.0.1:4433` in `npm run dev`, and `VITE_RELAY_URL` when it
is set (the production image sets `moqt://relay.moqtail.dev`).

## Documentation

- [Watch page](docs/viewer.md): layout, keys, rendition and priority, discovery, timeline and
  wire log.
- [Publish page](docs/publisher.md): streams, namespaces and tracks, share link.
- [Design choices](docs/design-choices.md): why LOC, SWITCH_FROM, one session, the priority
  range, the namespaces and the discovery check.
- [Measurements](docs/measurements.md): codec choice, a 6-stream load test, switch delay.
- [Known limitations](docs/known-limitations.md).
- [Deployment](docs/deployment.md): the production image and how to run it behind a host Caddy.
