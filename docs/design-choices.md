# Design choices

Why the demo works as it does. Each section gives the choice, the reason, the options not taken,
and the cost. Section numbers refer to MOQT `draft-ietf-moq-transport-22` (`moqt-22`),
MSF-01 (`draft-ietf-moq-msf-01`), CMSF-01 (`draft-ietf-moq-cmsf-01`), LOC (`draft-ietf-moq-loc-05`)
and `draft-ugur-moq-fast-switching-01`.
The pinned MOQtail library is the reference for the player's behaviour.

## Specifications

**Choice.** MOQT draft-22, MSF-01 for the catalog, LOC packaging.

**Why.** The pinned MOQtail relay and library speak draft-22 (ALPN `moqt-22`). MSF-01 is the
catalog format that the MOQtail player parses. MSF-02 cites MOQT draft-23, which the pin does
not speak.

**Note.** MSF-01 cites MOQT draft-18. Where it uses a draft-18 name, the demo uses the draft-22
one (for example PUBLISH_DONE, not SUBSCRIBE_DONE). CMSF-01 extends MSF-01 with CMAF packaging
(`CMSF-01 §3`). The demo publishes no CMAF track, so the CMSF-01 packaging rules do not apply.

**Deviations from MSF-01.**

- Each GoP is one subgroup, so one stream carries all objects of a group. `MSF-01 §6` says that
  each object MUST go on a new stream.
- The discovery check subscribes to the `catalog` track without a Joining FETCH, which `MSF-01 §5`
  requires to access the catalog. The check reads no catalog object: it only asks if the track
  exists (see [Discovery](#discovery-subscribe_namespace-then-a-paused-subscribe)).

## One player for each view, all on one session

**Choice.** Each view is its own `MOQtailPlayer`. All players on the page share one MOQT session
to the relay.

**Why.**

- Priorities order the objects that one publisher sends (`moqt-22 §5.1.2`). In one session, the
  subscriptions of all namespaces share one priority scheme, and the subscriber priority is
  considered first (`moqt-22 §5.1.3`). The draft gives separate sessions as the way to keep
  namespaces from pooling their priorities. With one session, the relay can send a large view's
  objects before a small view's. With one session per view, the views are separate sessions
  (here, separate connections) that compete for the link.
- Each view switches rendition by itself, without effect on the other views.
- The MOQtail player shares one session among all players of a page, so the demo gets one
  session without code of its own.

**Not chosen.** One main player with thumbnails. The demo needs each view to have its own
subscriptions, each with its own rendition and priority.

**Cost.** Players on one page reconnect together. A player plays only the first render group of
a catalog, so each source needs its own namespace and catalog (see
[Namespaces](#namespaces-and-sessions)). While no view is shown, discovery uses a session of its
own (see [Known limitations](known-limitations.md)).

## LOC packaging, not CMAF

**Choice.** Each video track uses LOC packaging (`MSF-01 §4.1`): one MOQT object for each encoded
frame, one MOQT group for each GoP.

**Why.**

- The MOQtail player plays LOC tracks through its canvas sink (`playout`), which draws decoded
  frames. CMAF tracks go to its MSE sink instead, which needs a `<video>` element and a
  `MediaSource` for each view.
- LOC is WebCodecs output with no muxer. The publisher sends each `EncodedVideoChunk` as it is,
  and the decoder description goes in the VideoConfig property of each keyframe.
- Each LOC object carries the wall-clock time of its encode tick, in µs, in the Timestamp property
  (`LOC §2.3.1.1`; the demo sends no Timescale, so the value is wall-clock time). The data
  timeline draws each object's delay as arrival time minus that time, above the smallest delay
  seen: the publisher's and the viewer's clocks can differ.

**Not chosen.**

- CMAF (CMSF-01). It needs a muxer in the publisher and the MSE sink in the viewer. The MOQtail
  web publisher (`apps/client-js`) sends CMAF tracks; the demo has its own LOC publisher.
- LOCMAF (`draft-einarsson-moq-locmaf`). In the MOQtail player, LOCMAF tracks also go to the MSE
  sink.

**Cost.** The canvas sink plays live streams only: a view cannot seek back.

## Simulcast ladder in one alternate group

**Choice.** Each source publishes two or three renditions of the same picture as separate
tracks. The catalog puts them in one render group (`MSF-01 §5.2.11`) and one alternate group
(`MSF-01 §5.2.12`). Group IDs are equal across the renditions of a source: group N starts at the
same frame on every rendition.

**Why.** The alternate group tells the player that the tracks show the same content and that it
subscribes to one of them. Equal group IDs make each group boundary a switch point on every
rendition.

**Cost.** The publisher encodes each frame once for each rendition. See
[Measurements](measurements.md#codec-choice) for the encoder load.

## 2 s GoP, one group for each GoP

**Choice.** A keyframe every 2 s. Each GoP is one MOQT group.

**Why.** `MSF-01 §4.1` requires the samples of one GoP to be in one group. A new subscription, and
a switch, can start only at a group, where the first object sent is a keyframe. With a 2 s GoP,
the next switch point is at most 2 s away. The group of a frame comes from its frame index, which
also counts dropped ticks, so the groups stay aligned across renditions. In a group, object IDs
count the frames sent, from 0 up by one (`MSF-01 §6.2`): a dropped frame leaves no gap, which the
player would otherwise wait on. After a dropped tick the publisher forces a keyframe, so a group
can hold more than one keyframe.

**Cost.** A shorter GoP switches faster but needs more bits for the same quality.
`draft-ugur-moq-fast-switching-01` offers several GoP lengths for each rendition to get both; the
demo does not use it.

## Rendition switch with SWITCH_FROM

**Choice.** A rendition switch is a SUBSCRIBE for the new track with the SWITCH_FROM parameter in
soft mode. The parameter names the subscription to the old track.

**Why.**

- SWITCH_FROM moves the subscription to the new track. The relay stops the old track where the
  new one starts, and ends the old subscription with PUBLISH_DONE. The viewer does not need to end
  the old subscription itself (`draft-ugur-moq-fast-switching-01 §7`). The library still cancels
  it in two cases: no object of the old track arrives for 2 s, or an object of the old track
  arrives after the player has read that track up to the switch point.
- Without it, a switch is a second SUBSCRIBE (the player's default), and the player holds two
  subscriptions for a time.
- In soft mode, the publisher keeps sending the old track up to the group before the new track's
  start group, so the view has no gap. The MOQtail player sends soft mode.

**Not chosen.** End the old subscription, then SUBSCRIBE to the new track. A live subscription
starts at the next group, so the view has no data until then, and the picture stops.

**Cost.**

- SWITCH_FROM is not in draft-22. It comes from moq-transport PRs #1674 (the parameter) and
  #1675 (soft mode), which were not merged when `draft-ugur-moq-fast-switching-01` was written. The
  MOQtail relay supports it; another relay may not.
- The old and the new rendition overlap for a short time: the old one ends at a group boundary
  after the new one starts (see [Known limitations](known-limitations.md)).

## The view's size picks the rendition

**Choice.** The rendition follows the share of the frame height that the view's video fills. The
height range is cut into equal bands, one for each rendition. The view's size is the only input:
bandwidth is not one.

**Why.**

- The demo shows that a view's size on the screen sets what it receives.
- A share of the frame, not screen pixels, gives the same renditions for the same layout on every
  screen.

**Not chosen.**

- The player's `abr()` plugin, which picks the rendition from bandwidth. It is not loaded: each
  view selects one rendition, and ABR chooses only among the selected renditions, so it would have
  no choice.
- SSTS (sender-side track switching, `draft-wilaw-moq-moqt-ssts`). The relay picks the rendition
  for each group from the bandwidth to the subscriber. The MOQtail relay and player support it
  behind a setting (`ssts_enable`, the `ssts()` plugin). The demo does not use it yet: the header
  shows `SSTS (WIP)` as inactive.

**Cost.** The rendition does not drop when the link is too slow. Then, as expected, the priority
(next section) decides which view gets its data first. This is not tested yet (see
[Known limitations](known-limitations.md)).

## SUBSCRIBER_PRIORITY from the rendition's rank

**Choice.** The rendition's rank in the ladder sets the subscription's SUBSCRIBER_PRIORITY: 64 for
the highest rendition, 192 for the lowest, even steps between. The viewer sends it with
REQUEST_UPDATE (`moqt-22 §9.5`): to the old subscription before a switch, and to the new
subscription once its first data stream opens.

**Why.**

- A lower number is a higher priority (`moqt-22 §5.1.1`). The largest view gets the highest
  rendition and the highest priority.
- A default priority SHOULD be in the middle of the range, 128 (`moqt-22 §5.1.3`). 64 and 192
  are at the same distance on each side of it, so other subscriptions at the default stay between
  them.
- The MOQtail player subscribes at a fixed priority, and `source()` has no option to change it.
  REQUEST_UPDATE changes the priority of a subscription that exists.

**Not chosen.** A source element that wraps the LOC source and sets the priority through the
player's `RequestHooks`. The hooks can change each SUBSCRIBE before it is sent, the switch
included, so the first data stream would also go out at the rendition's priority. The SSTS source
uses them. The demo has not tried this yet.

**Cost.** The first data stream of each subscription goes out at the player's priority (128). The
priority shows only when the link is congested (see [Known limitations](known-limitations.md)).

## Namespaces and sessions

**Choice.** Each stream is the namespace `multiview/<session>/<channel>`, with its own MSF catalog.
`<session>` is 8 random hex digits, made at each page load of Publish.

**Why.**

- The player plays only the first render group of a catalog. One catalog for each source lets one
  player for each view play one source.
- The session part keeps two publishers apart on a shared relay: two pages that use the same
  channel name have different namespaces.
- A viewer finds all channels of a session with one SUBSCRIBE_NAMESPACE on the prefix
  `multiview/<session>` (`moqt-22 §9.15`).
- A new session at each page load gives a returning publisher new namespaces. This avoids a relay
  problem with a publisher that returns on the same namespaces (see
  [Known limitations](known-limitations.md)).

**Cost.** A reload of Publish changes the session: old share links name streams that stopped.

## Discovery: SUBSCRIBE_NAMESPACE, then a paused SUBSCRIBE

**Choice.** The viewer lists a source only after a SUBSCRIBE to its `catalog` track with FORWARD 0
(`moqt-22 §9.20.18`) is accepted. It then ends that SUBSCRIBE at once.

**Why.** A NAMESPACE alone does not show that a stream is live: the pinned relay also announces
streams that stopped while their tracks are in its cache. The relay accepts the SUBSCRIBE for a
live stream and refuses it for a stopped one. FORWARD 0 means that no object is sent, so the
check costs no media.

**Cost.** One more request for each NAMESPACE. The check has two gaps, given in
[Known limitations](known-limitations.md).

## Publisher: software H.264 in a worker

**Choice.** The publisher encodes H.264 (`avc1.42e01f`) with `prefer-software`. The page
captures the frames and transfers them to a dedicated Web Worker, which encodes and publishes
them. Watch and Publish are two routes of one app.

**Why.**

- In a test with 5 cameras at 720p and 180p, software H.264 kept 30 fps, and hardware H.264
  dropped about half the frames. In a test with 10 parallel encoders only, HEVC gave 1 fps on
  hardware and 0 fps in software. See [Measurements](measurements.md#codec-choice).
- Chrome slows page timers in a hidden tab to about one a second; timers in a dedicated worker
  keep their rate. A worker keeps the streams live while the tab is hidden.
- With one app, a change from Publish to Watch is a route change, not a new page. The worker and
  its streams keep running, so one tab can publish and view.

**Cost.** Software encoding uses more CPU than hardware encoding. In the 5-camera test, Chrome CPU,
summed over its processes, was about 77 % against 42 %.
