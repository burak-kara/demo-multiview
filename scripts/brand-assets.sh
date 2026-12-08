#!/usr/bin/env bash
# Copyright 2026 The MOQtail Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Makes the page's icons and its Open Graph image in apps/web/public/ from MOQtail's artwork: the
# 1805 × 3197 PNG inside the submodule's client-js favicon.svg. Needs rsvg-convert and Chrome (set
# CHROME to its binary when it is not at the macOS path). Run it again when the artwork or
# scripts/og-card.html changes, and commit what it writes.
set -euo pipefail
cd "$(dirname "$0")/.."

readonly ARTWORK=vendor/moqtail/apps/client-js/public/favicon.svg
readonly OUT=apps/web/public
readonly CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
readonly ICON_BG='#0a0a0a' # --bg of apps/web/src/styles.css

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$OUT"

# Writes $1 as 4 little-endian bytes.
le32() {
  printf '%b' "$(printf '\\x%02x\\x%02x\\x%02x\\x%02x' \
    $(($1 & 255)) $(($1 >> 8 & 255)) $(($1 >> 16 & 255)) $(($1 >> 24 & 255)))"
}

# The icons: the artwork in a square view box, the glass in the middle.
perl -0777 -pe 's/width="1805" height="3197" viewBox="0 0 1805 3197"/width="3197" height="3197" viewBox="-696 0 3197 3197"/
  or die "the artwork is no longer 1805 x 3197\n"' "$ARTWORK" >"$work/square.svg"
rsvg-convert -w 48 -h 48 -o "$work/icon-48.png" "$work/square.svg"
rsvg-convert -w 192 -h 192 -o "$OUT/icon-192.png" "$work/square.svg"
# iOS fills a transparent touch icon with black: give it the page's background instead.
rsvg-convert -w 180 -h 180 -b "$ICON_BG" -o "$OUT/apple-touch-icon.png" "$work/square.svg"

# favicon.ico: an ICO header, one 16-byte directory entry and the 48 × 48 PNG.
{
  printf '\x00\x00\x01\x00\x01\x00'         # reserved, type 1 (icon), one image
  printf '\x30\x30\x00\x00\x01\x00\x20\x00' # 48 × 48, no palette, one plane, 32 bits per pixel
  le32 "$(($(wc -c <"$work/icon-48.png")))" # the size of the PNG
  le32 22                                   # where the PNG starts
  cat "$work/icon-48.png"
} >"$OUT/favicon.ico"

# og.png: scripts/og-card.html with the artwork, as Chrome renders it at 1200 × 630.
perl -0777 -ne 'print $1 if /base64,([^"]+)"/ or die "no PNG in the artwork\n"' "$ARTWORK" |
  base64 -d >"$work/glass.png"
cp scripts/og-card.html "$work/"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --user-data-dir="$work/chrome" --window-size=1200,630 --screenshot="$OUT/og.png" \
  "file://$work/og-card.html"
