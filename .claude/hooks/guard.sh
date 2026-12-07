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

# PreToolUse: enforce CLAUDE.md rules that a mistake cannot undo.
# A seatbelt, not a security boundary: it matches the plain command forms only.

# Succeed (return 0) when the command text holds a forbidden git form.
# The text is cut into segments at ; & | ( ) ` and newlines, quotes are dropped, and each
# segment is split into words. Quote parsing in bash is not reliable, so the checks on a
# commit stop at its first message or file option (-m, -F, --message, --file): message text
# cannot match, and options written after the message are not checked. Only --no-verify is
# checked on the whole text, in the caller.
forbidden_git() {
  local seg i j n sub t
  local -a w
  while IFS= read -r seg; do
    read -ra w <<<"$seg"
    n=${#w[@]}
    for ((i = 0; i < n; i++)); do
      [[ "${w[i]}" == git || "${w[i]}" == */git ]] && break
    done
    ((i < n)) || continue
    # Skip the options before the subcommand. -C <dir> only changes the directory, so it may
    # repeat and the subcommand behind it is checked as usual. Options that can redirect git or
    # inject configuration (-c, --git-dir, --work-tree) are refused.
    for ((i++; i < n; i++)); do
      case "${w[i]}" in
        -C) ((i++)) ;;
        -C* | -c* | --git-dir* | --work-tree* | --namespace* | --config-env*) return 0 ;;
        -*) ;;
        *) break ;;
      esac
    done
    ((i < n)) || continue
    sub=${w[i]}
    case "$sub" in
      stash) return 0 ;;
    esac
    for ((j = i + 1; j < n; j++)); do
      t=${w[j]}
      case "$sub" in
        add)
          [[ "$t" == . || "$t" == ./ || "$t" == --all || "$t" == --force || "$t" =~ ^-[a-zA-Z]*[Af] ]] && return 0
          ;;
        reset)
          [[ "$t" == --hard ]] && return 0
          ;;
        commit)
          [[ "$t" == --all || "$t" =~ ^-[a-zA-Z]*a ]] && return 0
          [[ "$t" == --message* || "$t" == --file* || "$t" =~ ^-[a-zA-Z]*[mF] ]] && break
          ;;
      esac
    done
  done < <(printf '%s\n' "$1" | tr -d "\"'" | tr ';&|()`\n' '\n')
  return 1
}

input=$(cat)
case "$(jq -r .tool_name <<<"$input")" in
  Edit|Write|NotebookEdit)
    path=$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")
    if [[ "$path" == "$CLAUDE_PROJECT_DIR/vendor/"* || "$path" == vendor/* ]]; then
      echo "vendor/ is the pinned moqtail submodule: never edit it (CLAUDE.md)" >&2
      exit 2
    fi
    ;;
  Bash)
    cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
    if forbidden_git "$cmd" || grep -q -- '--no-verify' <<<"$cmd"; then
      echo "Forbidden by CLAUDE.md: stage by explicit path; no git -c/--git-dir/--work-tree, add -A/--all/./-f, commit -a/--all, stash, reset --hard or --no-verify" >&2
      exit 2
    fi
    ;;
esac
exit 0
