# Publish page

The Publish page (`/publish`) runs up to 6 streams. Streams keep running while you look at the
Watch tab, so one browser tab can publish and view.

## Streams

Each card has a channel name, a source and a Go Live button. A source is a test pattern, a camera
or a screen share; a page can have at most 1 camera stream and 1 screen-share stream. A live card
shows `<fps> fps · <dropped> dropped · queue <q>`.

The relay is set in the RELAY URL field, which cannot change while connected. The page ignores
`?relay=`, so a crafted link cannot send your camera to another relay.

## Namespaces and tracks

Each stream is a namespace `multiview/<session>/<channel>`:

- `<session>` is 8 hex digits, made at page load.
- `<channel>` is 1 to 32 characters from `a-z`, `0-9` and `-`. It is also the catalog label and
  the text on the frame.

Each namespace has an MSF catalog (`catalog`) and LOC video tracks (H.264) with a 2 s GoP:

| Source                  | Track  | Size     | Bitrate  | Rate   |
| ----------------------- | ------ | -------- | -------- | ------ |
| Camera, screen share    | `high` | 1280×720 | 2 Mbps   | 30 fps |
|                         | `low`  | 320×180  | 250 kbps | 30 fps |
| Test pattern            | `high` | 1280×720 | 1 Mbps   | 10 fps |
|                         | `mid`  | 640×360  | 350 kbps | 10 fps |
|                         | `low`  | 320×180  | 125 kbps | 10 fps |

## Share link

Once a stream is live, the page makes a share link, `<origin>/?session=<id>` (plus `&relay=` for
a relay other than the default). The link names no channel: the viewer finds the session's
channels and offers them with "+" (see [Discovery](viewer.md#discovery)).

## Header

Both tabs show the same header bar. Its session count is the tab's own connection: the viewer's
on Watch, the publisher's on Publish (`0 WebTransport sessions` when the tab has none).
