# Watch page

The Watch page (`/`) has three parts, all visible at once on a screen at least 1280 px wide: the
player on the left, and on the right the data timeline with the wire log under it. Hovering or
selecting a view, a timeline lane or a log row highlights the same source in all three.

## Session

One to six views, each its own `MOQtailPlayer`, share one MOQT session to the relay. On a shared
session, while no view is shown, the viewer holds a discovery session of its own instead (see
[Discovery](#discovery)). The header counts the distinct sessions (one expected), and shows the
ALPN (`moqt-22`), the relay and the switching-mode chips (`SWITCH_FROM` on, `SSTS (WIP)` off).

## Layout

The player is a 16:9 frame of 12 x 6 cells.

- Drag a view to move it. Drag its bottom-right handle to resize it (the handle shows while the
  control bar shows, and on the bottom row it sits just above the bar). Edges snap to cells, and
  a view glides to its new place.
- Views may overlap. A view you press, click or select with a key comes to the top (the part that
  was covered fades in), and so does a view that moves, is resized or is added.
- "+" adds a view even when no free spot is left (it covers the least of the others).
- The layout is kept in `localStorage`, one saved place for each source: a source that returns
  takes its place back, even when a view covers it.

| Key           | Action                |
| ------------- | --------------------- |
| 1-6           | Select a view         |
| Arrows        | Move the selected one |
| Shift+arrows  | Resize it             |
| Delete        | Remove it             |
| Escape        | Clear the selection   |

## Control bar

The bar over the frame's bottom hides after 3 s without activity, and at once when the pointer
leaves the frame. It shows on pointer movement, a tap, Tab or a key the player handles (1-6,
arrows, Delete, Backspace, Escape), focus entering the player, and a new switch delay. Keyboard
focus in the bar and an open "Add view" (+) menu hold it shown.

## Rendition and priority

The rendition follows the share of the frame height that the view's video fills (not screen
pixels), so the same layout gives the same renditions on every screen. The rank in the catalog's
ladder sets SUBSCRIBER_PRIORITY, from 64 (highest rendition) to 192 (lowest).

When a move or resize ends, the viewer sends REQUEST_UPDATE for the priority, then a SUBSCRIBE
with SWITCH_FROM for the new rendition; the relay hands over at the next group (every 2 s).

## Discovery

The viewer sends SUBSCRIBE_NAMESPACE on the session's prefix, `multiview/<session>`. On a shared
session while no view is shown, it does so on a discovery session of its own; when the first
view's player connects, discovery moves to the shared session and the discovery session closes.

A NAMESPACE alone does not list a source: the relay also announces streams that stopped (see
[Known limitations](known-limitations.md)). For each NAMESPACE the viewer sends a paused SUBSCRIBE
(FORWARD 0) to the source's `catalog` track. The source is listed when the SUBSCRIBE is accepted,
and the viewer then ends it with UNSUBSCRIBE; a REQUEST_ERROR leaves the source out. On its own
session, the viewer also lists only the channels that the page has live.

- A share link (`?session=` without `?sources=`) opens on an empty player that counts the
  session's channels: each one is in the "Add view" (+) list, and none joins by itself.
- Otherwise, sources that publish later (NAMESPACE) join the layout by themselves until you first
  add, remove, move or resize a view; after that they go to the "Add view" (+) list.
- Sources leave the list when they stop (NAMESPACE_DONE). A source that is already shown stays on
  screen, marked "publisher left", until you remove its view.

## Data timeline

One lane per subscribed track: a bar for each stream, a delay line for each object (arrival time
minus LOC capture time, above the smallest delay seen), and markers for SUBSCRIBE, REQUEST_UPDATE
and the end of a subscription. A paused SUBSCRIBE (the discovery check) gets no lane. During a
SWITCH_FROM handover the old and the new lane overlap for a short time: the old rendition ends at
a group boundary after the new one starts.

## Wire log

The control messages of the session, with time, direction, request id and the fields that
matter, the discovery checks included. A reply shows its request id and round-trip time when the
match is certain. Filter by view, pause, copy as text. A SUBSCRIPTION ENDED note says who ended a
subscription: PUBLISH_DONE from the publisher, or STOP_SENDING by this subscriber.
