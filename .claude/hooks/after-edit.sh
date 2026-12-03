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

# PostToolUse on Edit|Write: format the file (once node_modules exists), then check its license header.
path=$(jq -r '.tool_input.file_path // empty')
[[ -z "$path" || ! -f "$path" || "$path" == */vendor/* ]] && exit 0
case "$path" in
  "$CLAUDE_PROJECT_DIR"/*) ;;
  *) exit 0 ;; # outside the repo (scratch, other projects)
esac
if [[ -x "$CLAUDE_PROJECT_DIR/node_modules/.bin/prettier" ]]; then
  case "$path" in
    *.ts|*.tsx|*.mjs|*.js|*.json|*.md|*.yaml|*.yml|*.css|*.html)
      (cd "$CLAUDE_PROJECT_DIR" && node_modules/.bin/prettier --write --ignore-unknown --log-level warn "$path") >&2
      ;;
  esac
fi
case "$path" in
  */vite.config.*|*/vitest.config.*) ;;
  *.ts|*.tsx|*.rs|*.sql|*.mjs|*.yaml|*.yml)
    if ! head -5 "$path" | grep -qi 'copyright .* The MOQtail Authors'; then
      echo "$path: Apache-2.0 header missing (CLAUDE.md, Conventions); copy it from a neighbouring file" >&2
      exit 2
    fi
    ;;
esac
exit 0
