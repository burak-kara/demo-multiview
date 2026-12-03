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
