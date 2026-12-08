# Known limitations

What the demo, the pinned MOQtail library and the relay do not do yet. See the
[README](../README.md) for what the demo shows and how to run it.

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
- **The relay lists stopped streams to new viewers.** The pinned relay keeps a stopped stream's
  tracks in its cache (`cache_expiration`, 30 min in `relay/relay.yaml`). Until they expire, a new
  SUBSCRIBE_NAMESPACE also gets NAMESPACE for that stream, and no NAMESPACE_DONE follows. Before
  "+" offers a source, the viewer sends a paused SUBSCRIBE (FORWARD 0) to its catalog track and
  ends it at once: the relay accepts it for a live stream and answers DOES_NOT_EXIST for a stopped
  one. Each check shows in the wire log. For about 2 s after Stop the relay still holds the
  stopped tracks (`publish_done_stream_timeout`; the PUBLISH_DONE carries a stream count of 0) and
  accepts the check: a viewer that subscribes in that window (a new tab, or the first view added)
  offers the stopped stream until all its views are closed or the page is reloaded (at most until
  the cache expires). The other way round, a check can reach the publisher before it has set up
  its catalog track (on a slow or lossy link): the publisher answers DOES_NOT_EXIST, and that
  viewer does not offer the live stream until all its views are closed or the page is reloaded.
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
