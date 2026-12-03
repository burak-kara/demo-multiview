# MOQtail multi-view demo

A publisher sends several camera tracks over MOQT, and a viewer shows them as a main view plus
tiles on one WebTransport session. It uses MOQT draft-22, MSF-01 and LOC packaging, with
[MOQtail](https://github.com/moqtail/moqtail) as the client library and relay.

## What it shows

- **One session for all views.** Each view is its own `MOQtailPlayer`, and all players share
  one MOQT session to the relay.
- **Priority per view.** The main view's subscriptions run at SUBSCRIBER_PRIORITY 64, the tiles'
  at 192 (lower is more important). The relay orders its streams by priority; this has not been
  measured under a bandwidth limit yet.
- **Fast main-view switch with SWITCH_FROM.** The main view plays the 720p rendition (`high`),
  the tiles the 180p one (`low`). Selecting a tile switches both views with a SUBSCRIBE that
  carries SWITCH_FROM; the relay hands over at the next group (every 2 s).

Each camera is a namespace `multiview/cam-<n>` with an MSF catalog (`catalog`) and two LOC video
tracks, `high` (1280×720, 2 Mbps) and `low` (320×180, 250 kbps), at 30 fps with a 2 s GoP.

## Run

Requirements: Node.js 24, npm, Rust (cargo), [mkcert](https://github.com/FiloSottile/mkcert),
and Chrome with `chrome://flags/#webtransport-developer-mode` enabled.

```sh
git submodule update --init vendor/moqtail
npm run build:moqtail   # builds the moqtail-ts library from the submodule
npm install
npm run certs           # local TLS certificate for the relay (once)
npm run relay           # relay on 127.0.0.1:4433; stop with: npm run relay -- stop
```

Use `127.0.0.1` in URLs, not `localhost`: on macOS `localhost` resolves to `::1` first, and the
relay listens on IPv4 only.

Then start the two apps, each in its own terminal:

```sh
npm run dev:publisher   # http://localhost:5173: pick 1-5 cameras, then Start
npm run dev:viewer      # http://localhost:5174: the multi-view page
```

Viewer URL parameters: `?views=1..5` (default 5) and `?relay=moqt://host:port` (default
`moqt://127.0.0.1:4433`). Select a view, or press 1–5, to make it the main view. The stats
panel under the views shows the number of MOQT sessions, the latest switch delay, and each view's
role, rendition, priority and state.

## Codec

The publisher encodes H.264 in software by default (`apps/publisher/src/config.ts`). Measured on
an Apple M1 Pro with Chrome 158, publishing 5 cameras × (720p + 180p) at 30 fps for 60 s:

| Encoder         | Dropped ticks (of ~9000) | Chrome CPU (sum of processes) |
| --------------- | ------------------------ | ----------------------------- |
| H.264, software | 2                        | ~77 %                         |
| H.264, hardware | ~4200                    | ~42 %                         |

An encoder-only test with 10 parallel encoders gave 30 fps each for software H.264, 23 fps for
hardware H.264, 1 fps for hardware HEVC and 0 fps for software HEVC: the hardware encoders
saturate at about 5 parallel 720p sessions. HEVC stays selectable on the publisher page, but
it does not keep up with this load.

## Switch delay

The switch delay runs from the click to the first object of the new main view's `high`
rendition. Measured on the same machine, with a local relay and a 2 s GoP:

| Case                                  | Switch delay |
| ------------------------------------- | ------------ |
| 5 cameras, select tile 3              | 1887 ms      |
| 5 cameras, select tile 3 (again)      | 1842 ms      |
| 4 cameras, select tile 2              | 971 ms       |
| 5 cameras, 10 clicks in 3 s, last one | 5060–5086 ms |

The delay depends on where in the GoP the click falls, since the relay switches at the next
group. In a burst of clicks, the swap in progress finishes first, then the last click applies.

## Known limitations

- **Priority shows only under congestion.** On a local relay every stream fits on the link, so
  the main view and the tiles play the same. A bandwidth limit between the relay and the viewer
  is needed to see an effect; that test is not done yet.
- **The player subscribes at a fixed priority.** The viewer changes each subscription's priority
  with REQUEST_UPDATE right after the relay accepts it. The relay applies a new priority to the
  streams it opens after that, so the first stream of a subscription can still go out at the
  default priority (128).
- **A priority update can close the session in a narrow window.** The library's
  `subscribeUpdate` closes the session when the request's stream is already closed. The viewer
  skips cancelled and finished subscriptions, but a subscription that the player is cancelling
  at that moment cannot be detected. All views then reconnect.
- **One render group per catalog.** The player plays only the first render group of a catalog,
  so each camera has its own namespace and catalog.
- **Demotion after promotion.** On a switch, the old main view leaves `high` only after the new
  one plays it, so for up to one more group both views receive `high`.
- **Restart the relay after the publisher.** When the publisher restarts on a running relay,
  new viewers get no data from the returning tracks. Stop and start the relay
  (`npm run relay -- stop`, then `npm run relay`) before you start the publisher again.
- **No SSTS yet.** Rendition choice is manual (main or tile), not relay-driven.
