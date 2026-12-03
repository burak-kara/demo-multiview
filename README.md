# MOQtail multi-view demo

A publisher sends several camera tracks over MOQT, and a viewer shows them as a main view plus
tiles on one WebTransport session. It uses MOQT draft-22, MSF-01 and LOC packaging, with
[MOQtail](https://github.com/moqtail/moqtail) as the client library and relay.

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
