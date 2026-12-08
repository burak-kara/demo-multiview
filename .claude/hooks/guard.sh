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
# checked on the whole text, in the caller. $2 is the directory the command runs in; -C options
# change it. A push or an allow-list change sets $reason to its own message.
forbidden_git() {
  local seg i j n sub t dir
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
    dir=$2
    for ((i++; i < n; i++)); do
      case "${w[i]}" in
        -C)
          ((i++))
          t=${w[i]:-.}
          [[ "$t" == "~"* ]] && t=$HOME${t#"~"}
          [[ "$t" == /* ]] && dir=$t || dir=$dir/$t
          ;;
        -C* | -c* | --git-dir* | --work-tree* | --namespace* | --config-env*) return 0 ;;
        -*) ;;
        *) break ;;
      esac
    done
    ((i < n)) || continue
    sub=${w[i]}
    case "$sub" in
      stash) return 0 ;;
      push)
        reason=$(push_problem "$dir" "${w[@]:i+1}")
        [[ -n "$reason" ]] && return 0
        ;;
      config)
        # Git config keys ignore case. Only the read forms may name the key.
        t=" ${w[*]:i+1} "
        if [[ "${t,,}" == *claude.allowpush* &&
          ! "$t" =~ \ (--get|--get-all|--get-regexp|--list|-l|get|list)\  ]]; then
          reason="Only the user changes claude.allowPush (git config, run with ! in the prompt)"
          return 0
        fi
        ;;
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
  done < <(printf '%s\n' "$1" | tr -d "\"'\\\\" | tr ';&|()`\n' '\n')
  return 1
}

# Prints why a push with arguments $2... from directory $1 is refused, or nothing when it may go.
# Prints a remote URL as lowercase host/path: no scheme, user, trailing slash or .git, and the
# scp form (git@host:owner/repo) with a slash for its colon.
normalize_url() {
  local u=${1,,}
  u=${u#*://}
  [[ "$u" == *@* ]] && u=${u#*@}
  [[ "$1" != *://* && "$u" == *:* ]] && u=${u/:/\/}
  u=${u%/}
  u=${u%.git}
  printf '%s\n' "${u%/}"
}

# A push may go to a remote whose push URL equals, after normalize_url, one of the
# `claude.allowPush` values of the project's checkout (the user sets them as host/owner/repo).
# The URL is resolved in $1, so a throwaway clone of an allowed remote may push too. A forced push
# must use --force-with-lease. A `cd <dir> && git push` is checked in the session's directory.
push_problem() {
  local dir=$1 remote='' t url branch allowed
  shift
  while (($#)); do
    t=$1
    shift
    case "$t" in
      --force-with-lease* | --force-if-includes) ;;
      --force | --mirror)
        echo "Forced push ($t): use --force-with-lease, and only after the user approves"
        return
        ;;
      --repo=*) remote=${t#--repo=} ;;
      --repo)
        remote=${1:-}
        shift
        ;;
      -o | --push-option | --receive-pack | --exec) shift ;;
      --*) ;;
      -*)
        if [[ "$t" =~ ^-[a-zA-Z]*f ]]; then
          echo "Forced push ($t): use --force-with-lease, and only after the user approves"
          return
        fi
        ;;
      *)
        if [[ -z "$remote" ]]; then
          remote=$t
        elif [[ "$t" == +* ]]; then
          echo "Forced push (refspec $t): use --force-with-lease, and only after the user approves"
          return
        fi
        ;;
    esac
  done
  if [[ -z "$remote" ]]; then
    branch=$(git -C "$dir" symbolic-ref --short -q HEAD 2>/dev/null)
    remote=$(git -C "$dir" config "branch.$branch.pushRemote" ||
      git -C "$dir" config remote.pushDefault ||
      git -C "$dir" config "branch.$branch.remote" ||
      echo origin)
  fi
  if [[ "$remote" == *[:/]* ]]; then
    url=$remote
  elif ! url=$(git -C "$dir" remote get-url --push "$remote" 2>/dev/null); then
    echo "Push refused: cannot resolve the push URL of remote '$remote' in $dir"
    return
  fi
  while IFS= read -r allowed; do
    [[ -n "$allowed" && "$(normalize_url "$url")" == "$(normalize_url "$allowed")" ]] && return
  done < <(git -C "$CLAUDE_PROJECT_DIR" config --get-all claude.allowPush 2>/dev/null)
  echo "Push to $url refused: it is not in claude.allowPush. Ask the user; only the user adds a remote there (git config --add claude.allowPush <host>/<owner>/<repo>)"
}

input=$(cat)
reason=''
case "$(jq -r .tool_name <<<"$input")" in
  Edit|Write|NotebookEdit)
    path=$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")
    if [[ "$path" == "$CLAUDE_PROJECT_DIR/vendor/"* || "$path" == vendor/* ]]; then
      echo "vendor/ is the pinned moqtail submodule: never edit it (CLAUDE.md)" >&2
      exit 2
    fi
    if [[ "$path" == */.git/config || "$path" == .git/config ]]; then
      echo "Only the user edits the git config (it holds claude.allowPush)" >&2
      exit 2
    fi
    ;;
  Bash)
    cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
    cwd=$(jq -r '.cwd // empty' <<<"$input")
    if forbidden_git "$cmd" "${cwd:-$CLAUDE_PROJECT_DIR}" || grep -q -- '--no-verify' <<<"$cmd"; then
      if [[ -n "$reason" ]]; then
        echo "$reason" >&2
        exit 2
      fi
      echo "Forbidden by CLAUDE.md: stage by explicit path; no git -c/--git-dir/--work-tree, add -A/--all/./-f, commit -a/--all, stash, reset --hard or --no-verify" >&2
      exit 2
    fi
    ;;
esac
exit 0
