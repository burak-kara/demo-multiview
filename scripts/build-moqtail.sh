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

# Builds moqtail-ts (vendor/moqtail/libs/moqtail-ts) into its dist/, which this repo links as
# the `moqtail` package. Only ignored files change in the submodule. CI=true skips moqtail's
# husky install, which would set git hooks in the submodule.
set -euo pipefail
cd "$(dirname "$0")/.."
CI=true npm --prefix vendor/moqtail ci --workspace libs/moqtail-ts --include-workspace-root=false
npm --prefix vendor/moqtail/libs/moqtail-ts run transpile
