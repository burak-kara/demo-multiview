# MOQtail multiview demo

A publisher sends several camera tracks over MOQT, and a viewer shows them as a multiview player
on one WebTransport session. It uses MOQT draft-22, MSF-01 with CMSF-01, and LOC packaging, with
[MOQtail](https://github.com/moqtail/moqtail) as the client library and relay. SWITCH_FROM is not
in draft-22: it comes from draft-ugur-moq-fast-switching-01 (moq-transport PRs #1674 and #1675).

## What it shows

The viewer page has three parts, all visible at once on a screen at least 1280 px wide: the
player on the left, and on the right the data timeline with the wire log under it. Hovering or
selecting a view, a timeline lane or a log row highlights the same source in all three.

- **One session for all views.** One to six views, each its own `MOQtailPlayer`, share one MOQT
  session to the relay. On a shared session, while no view is shown, the viewer holds a discovery
  session of its own instead. The header counts the distinct sessions (one expected), and shows
  the ALPN (`moqt-22`), the relay and the switching-mode chips (`SWITCH_FROM` on, `SSTS (WIP)` off).
- **Views on a grid.** The player is a 16:9 frame of 12 x 6 cells. Drag a view to move it, drag
  its bottom-right handle to resize it (the handle shows while the control bar shows, and on the
  bottom row it sits just above the bar); edges snap to cells, and a view glides to its new place.
  Views may overlap: a view you press, click or select with a key comes to the top (the part that
  was covered fades in), and so does a view that moves, is resized or is added. "+" adds a view
  even when no free spot is left (it covers the least of the others). Keys 1-6 select a view,
  arrows move it, Shift+arrows resize it, Delete removes it, Escape clears the selection. The
  layout is kept in `localStorage`, one saved place for each source: a source that returns takes
  its place back, even when a view covers it.
- **Control bar.** The bar over the frame's bottom hides after 3 s without activity, and at once
  when the pointer leaves the frame. It shows on pointer movement, a tap, Tab or a key the player
  handles (1-6, arrows, Delete, Backspace, Escape), focus entering the player, and a new switch
  delay. Keyboard focus in the bar and an open "Add view" (+) menu hold it shown.
- **View size sets rendition and priority.** The rendition follows the share of the frame height
  that the view's video fills (not screen pixels), so the same layout gives the same renditions
  on every screen. The rank in the catalog's ladder sets SUBSCRIBER_PRIORITY, from 64 (highest
  rendition) to 192 (lowest). When a move or resize ends, the viewer sends REQUEST_UPDATE for
  the priority, then a SUBSCRIBE with SWITCH_FROM for the new rendition; the relay hands over at
  the next group (every 2 s).
- **Discovery.** The viewer sends SUBSCRIBE_NAMESPACE on the session's prefix,
  `multiview/<session>`. On a shared session while no view is shown, it does so on a discovery
  session of its own; when the first view's player connects, discovery moves to the shared
  session and the discovery session closes. A share link (`?session=` without `?sources=`) opens on an empty player that
  counts the session's channels: each one is in the "Add view" (+) list, and none joins by itself.
  Otherwise, sources that publish later (NAMESPACE) join the layout by themselves until you first
  add, remove, move or resize a view; after that they go to the "Add view" (+) list. They leave
  the list when they stop (NAMESPACE_DONE). A source that is already shown stays on screen, marked
  "publisher left", until you remove its view.
- **Data timeline.** One lane per subscribed track: a bar for each stream, a delay line for each
  object (arrival time minus LOC capture time, above the smallest delay seen), and markers for
  SUBSCRIBE, REQUEST_UPDATE and the end of a subscription. During a SWITCH_FROM handover the old
  and the new lane overlap for a short time: the old rendition ends at a group boundary after the
  new one starts.
- **Wire log.** The control messages of the session, with time, direction, request id and the
  fields that matter; a reply shows its request id and round-trip time when the match is
  certain. Filter by view, pause, copy as text. A SUBSCRIPTION ENDED note says who ended a
  subscription: PUBLISH_DONE from the publisher, or STOP_SENDING by this subscriber.

Each source is a namespace `multiview/<session>/<channel>`, where `<session>` is 8 hex digits
and `<channel>` is 1 to 32 characters from `a-z`, `0-9` and `-` (also the catalog label and the
text on the frame). Each source has an MSF catalog (`catalog`) and LOC video tracks with a 2 s
GoP: camera and screen share send `high` (1280×720, 2 Mbps) and `low` (320×180, 250 kbps) at
30 fps; test pattern sends `high` (1280×720, 1 Mbps), `mid` (640×360, 350 kbps) and `low`
(320×180, 125 kbps) at 10 fps.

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

Then start the app:

```sh
npm run dev   # http://localhost:5173
```

Two tabs share one page: Watch at `/` and Publish at `/publish`.

Publish runs up to 6 streams. Each card has a channel name (`a-z`, `0-9`, `-`, 1 to 32
characters), a source and a Go Live button. A source is a test pattern, a camera or a screen
share; a page can have at most 1 camera stream and 1 screen-share stream. A camera or screen
share sends 720p and 180p at 30 fps; a test pattern sends 720p, 360p and 180p at 10 fps. Each
stream goes to `multiview/<session>/<channel>`; the session is 8 hex digits, made at page load.
A live card shows `<fps> fps · <dropped> dropped · queue <q>`. Once a stream is live, the page
makes a share link, `<origin>/?session=<id>` (plus `&relay=` for a relay other than the
default). The link names no channel: the viewer finds the session's channels and offers them
with "+". Streams run while you look at the Watch tab, so one tab can publish and view. Both tabs
show the same header bar; its session count is the tab's own connection: the viewer's on Watch,
the publisher's on Publish (`0 WebTransport sessions` when the tab has none).

Watch URL parameters: `?session=<id>` names the session to follow (default: this page's own
session), `?sources=cam,slides` names one to six published channels of that session to show at
once (optional; a share link has none), and
`?relay=moqt://host:port` sets the relay of a shared session (default `moqt://127.0.0.1:4433`).
Publishing and Watch on the page's own session ignore `?relay=`: they use the relay in the
RELAY URL field, which cannot change while connected.

## Codec

The publisher encodes H.264 in software (`apps/web/src/publish/config.ts`). An earlier test
published 5 cameras × (720p + 180p) at 30 fps for 60 s on an Apple M1 Pro with Chrome 158:

| Encoder         | Dropped ticks (of ~9000) | Chrome CPU (sum of processes) |
| --------------- | ------------------------ | ----------------------------- |
| H.264, software | 2                        | ~77 %                         |
| H.264, hardware | ~4200                    | ~42 %                         |

An encoder-only test with 10 parallel encoders gave 30 fps each for software H.264, 23 fps for
hardware H.264, 1 fps for hardware HEVC and 0 fps for software HEVC: the hardware encoders
saturate at about 5 parallel 720p sessions. HEVC is not offered: it does not keep up with this
load.

### Publish page, 6 streams

Worst case: 1 camera, 1 screen share and 4 test patterns, published from one Chrome tab that
shows the Watch tab with all 6 views playing; 60 s, sampled each second from the encoder
statistics. Conditions: Apple M1 Pro, Chrome 158.0.8127.108, relay on the same machine,
window in the foreground, the Publish tab not shown (Watch was shown). The camera is Chrome's
fake capture device (`--use-fake-device-for-media-stream`), the screen share is a tab capture
(`--auto-select-tab-capture-source-by-title`).

| Stream (rate)        | Encode fps (min / max) | Dropped ticks | Queue (max) | Longest still view |
| -------------------- | ---------------------- | ------------- | ----------- | ------------------ |
| camera (30 fps)      | 30 / 30                | 0             | 1           | 0.25 s             |
| screen share (30)    | 30 / 30                | 0             | 1           | 0.25 s             |
| test pattern x4 (10) | 10 / 10                | 0             | 1           | 0.5 to 0.75 s      |

All 6 views stayed in the playing state for the whole 60 s. A real camera was not measured. The
figures come from one run on one machine; weaker laptops show their own figures in the card
health line.

## Switch delay

A switch happens when a view changes rendition (a resize or a layout change): the SUBSCRIBE for
the new rendition carries SWITCH_FROM, and the relay switches at the next group, so the delay
depends on where in the 2 s GoP the change falls. The switch delay with the current layout
(resize end to the first object of the new rendition) is not measured yet.

## Known limitations

- **Priority shows only under congestion.** On a local relay every stream fits on the link, so
  large and small views play the same. A bandwidth limit between the relay and the viewer
  is needed to see an effect; that test is not done yet.
- **The player subscribes at a fixed priority.** The viewer changes each subscription's priority
  with REQUEST_UPDATE once the first data stream of the subscription opens (the library gives no
  earlier signal that the subscription is accepted). The relay applies a new priority to the
  streams it opens after that, so the first stream of a subscription goes out at the default
  priority (128).
- **A priority update can close the session in a narrow window.** The library's
  `subscribeUpdate` closes the session when the request's stream is already closed. The viewer
  skips cancelled and finished subscriptions, but a subscription that the player is cancelling
  at that moment cannot be detected. All views then reconnect.
- **One render group per catalog.** The player plays only the first render group of a catalog,
  so each source has its own namespace and catalog.
- **Old rendition overlaps the new one.** On a rendition switch, the old rendition stops only
  after the new one plays (the relay ends it with PUBLISH_DONE). There is a short overlap: the
  old rendition ends at a group boundary after the new one starts, so the view receives both.
- **Restart the relay after an external publisher.** When a publisher restarts on the same
  namespaces on a running relay, new viewers get no data from the returning tracks. Stop and start
  the relay (`npm run relay -- stop`, then `npm run relay`) before you start the publisher again.
  The Publish page avoids the case: each page load makes a new session, so a returning publisher has
  new namespaces.
- **One session for each page load.** Reload Publish and the session id changes: the old share
  links name streams that have stopped. A stopped channel name cannot be used again in the same
  session (the page keeps the name burnt, because the relay can still announce the old
  namespace); give the new stream another name.
- **The relay has 10 s to answer a start.** moqtail sets no time limit on connect,
  PUBLISH_NAMESPACE or PUBLISH. The Publish page fails a start after 10 s. A reply that arrives
  later is withdrawn while another stream keeps the session up; otherwise the page closes the
  session at the deadline.
- **Publish ignores `?relay=`.** A crafted link cannot send your camera to another relay. Set the
  relay in the RELAY URL field, before the first Go Live.
- **The relay announces streams that stopped.** After a stream with a viewer
  stops, the relay still answers SUBSCRIBE_NAMESPACE with its namespace, and a SUBSCRIBE to its
  tracks gets SUBSCRIBE_OK and no media (the catalog can still arrive). A view that receives no
  media data within 6 s of each connection says "Publisher left"; media that comes later brings
  it back. Watch on the own session shows and offers only the streams that this page has live.
- **SSTS is not implemented yet.** The rendition follows the view's size, not the relay; the
  header shows `SSTS (WIP)` as inactive.
- **Discovery uses a second session while no view is shown.** The players' shared client is not
  exported by moqtail-ts, so the viewer reaches it only from a started player.
  Until a view's player connects, the viewer sends SUBSCRIBE_NAMESPACE on a session of its own;
  for a moment at the handover both sessions are open. A discovery session that the relay closes
  is not opened again until the last view is removed or the page is reloaded.
- **A share link offers streams that stopped.** On a shared session the viewer
  cannot tell which announced channels are still live, so "+" can offer a channel that stopped;
  its view says "Publisher left".
- **Replies are paired only when certain.** The client reports a reply without its request id.
  SUBSCRIBE_OK, and a REQUEST_ERROR to a SUBSCRIBE, are matched through the request. REQUEST_OK
  and the other REQUEST_ERRORs are matched only while one request waits for such a reply. Other
  replies show no request id and no round-trip time.
- **A view whose publisher left keeps retrying.** When a publisher leaves, its view stays on
  screen and the player keeps retrying its subscriptions until you remove the view (a player cannot
  stop one source's requests without `destroy()`, which also releases the shared session).
