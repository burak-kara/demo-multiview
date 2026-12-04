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

# Starts the moqtail relay in the background and records its PID, or stops it by that PID.
#   scripts/relay.sh         build, start, write relay/relay.pid, log to relay/relay.log
#   scripts/relay.sh stop    stop the relay started here
set -euo pipefail
cd "$(dirname "$0")/.."
pid_file=relay/relay.pid
binary=vendor/moqtail/target/release/relay

# True when the PID in the PID file is still this relay. After a reboot the PID can belong to
# another process, which must not be stopped or taken for a running relay.
recorded_relay_running() {
  [[ -f $pid_file ]] || return 1
  [[ "$(ps -p "$(<"$pid_file")" -o command= 2>/dev/null)" == "$binary --config relay/relay.yaml"* ]]
}

if [[ "${1:-}" == stop ]]; then
  [[ -f $pid_file ]] || { echo "no $pid_file: relay not started here" >&2; exit 1; }
  pid=$(<"$pid_file")
  if recorded_relay_running; then
    kill "$pid" && echo "sent SIGTERM to relay $pid (it drains for ~10 s)"
  else
    echo "PID $pid is not the relay started here (stale $pid_file): nothing to stop" >&2
  fi
  rm -f "$pid_file"
  exit 0
fi

if recorded_relay_running; then
  echo "relay already running (PID $(<"$pid_file"))" >&2
  exit 1
fi

cargo build --release --manifest-path vendor/moqtail/Cargo.toml -p relay
mkdir -p relay/logs
"$binary" --config relay/relay.yaml >relay/relay.log 2>&1 &
echo $! >"$pid_file"
echo "relay started (PID $!), log: relay/relay.log"
