# MOQtail multi-view demo

A publisher sends several camera tracks over MOQT, and a viewer shows them as a multiview player
on one WebTransport session. It uses MOQT draft-22, MSF-01 and LOC packaging, with
[MOQtail](https://github.com/moqtail/moqtail) as the client library and relay.

## What it shows

The viewer page has three parts, all visible at once on a screen at least 1280 px wide: the
player on the left, and on the right the data timeline with the wire log under it. Hovering or
selecting a view, a timeline lane or a log row highlights the same source in all three.

- **One session for all views.** One to six views, each its own `MOQtailPlayer`, share one MOQT
  session to the relay. The header counts the distinct sessions (one expected), and shows the
  ALPN, the relay and the switching mode.
- **Views on a grid.** The player is a 16:9 frame of 12 x 6 cells. Drag a view to move it, drag
  its bottom-right handle to resize it; edges snap to cells and views never overlap. Keys 1-6
  select a view, arrows move it, Shift+arrows resize it, Delete removes it, Escape clears the
  selection. The layout is kept in `localStorage` per source.
- **View size sets rendition and priority.** The rendition follows the share of the frame height
  that the view's video fills (not screen pixels), so the same layout gives the same renditions
  on every screen. The rank in the catalog's ladder sets SUBSCRIBER_PRIORITY, from 64 (highest
  rendition) to 192 (lowest). When a move or resize ends, the viewer sends REQUEST_UPDATE for
  the priority, then a SUBSCRIBE with SWITCH_FROM for the new rendition; the relay hands over at
  the next group (every 2 s).
- **Discovery.** The viewer sends SUBSCRIBE_NAMESPACE on the prefix `multiview` on the shared
  session. Sources that publish later appear in the "+ view" list (NAMESPACE) and leave it when
  they stop (NAMESPACE_DONE).
- **Data timeline.** One lane per subscribed track: a bar for each stream, a delay line for each
  object (arrival time minus LOC capture time, above the smallest delay seen), and markers for
  SUBSCRIBE, REQUEST_UPDATE and the end of a subscription. During a SWITCH_FROM handover the old
  and the new lane overlap.
- **Wire log.** The control messages of the session, with time, direction, request id and the
  fields that matter; a reply shows its request id and round-trip time when the match is
  certain. Filter by view, pause, copy as text. A SUBSCRIPTION ENDED note says who ended a
  subscription: PUBLISH_DONE from the publisher, or STOP_SENDING by this subscriber.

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

Viewer URL parameters: `?sources=cam-1,cam-2` names one to six published sources (the namespace
suffixes under `multiview`; the camera numbers you started in the publisher) and `?relay=moqt://host:port`
sets the relay (default `moqt://127.0.0.1:4433`). Open the viewer with at least one published source named in
`?sources=`; without it the page asks for a source name.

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
- **No SSTS yet.** The rendition follows the view's size, not the relay.
- **Discovery needs one named source.** The players' shared client is not exported by moqtail-ts,
  so the viewer reaches it only from a started player. At least one source must be named in
  `?sources=`; the others are then found with SUBSCRIBE_NAMESPACE.
- **Replies are paired only when certain.** The client reports a reply without its request id.
  SUBSCRIBE_OK is matched through its track alias; REQUEST_OK and REQUEST_ERROR only while one
  request waits for such a reply. Other replies show no request id and no round-trip time.
- **"Subscription ended" is the viewer's own note.** The client reports STOP_SENDING by no
  event, so the viewer checks every 100 ms whether a SUBSCRIBE is gone; the note is timed to
  within 100 ms and marked as approximate.
- **A view whose publisher left keeps retrying.** Its player retries its subscriptions until
  you remove the view: a player cannot stop one source's requests without `destroy()`, which
  also releases the shared session.
