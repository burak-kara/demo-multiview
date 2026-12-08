# Measurements

## Codec choice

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

## Publish page, 6 streams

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
