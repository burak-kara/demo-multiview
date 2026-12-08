# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
`AGENTS.md`, if added, only points here.

## What this is

The MOQtail multiview demo: one or more publishers send several camera tracks over MOQT, and a
viewer shows them as a grid and can switch the main view. It is a new project, written from
scratch.

The demo follows MOQT draft-ietf-moq-transport-22, MSF-01 (draft-ietf-moq-msf-01) and CMSF-01
(draft-ietf-moq-cmsf-01, which extends MSF-01). MSF-01 cites MOQT draft-18: where it disagrees
with draft-22, say so; do not guess.

MOQtail is a git submodule at `vendor/moqtail`, pinned to a `moqtail/moqtail` main commit
(draft-22, ALPN `moqt-22`, as of `af2bc0d`). Never edit files under `vendor/`: what the pinned
library lacks is handled in this repo and listed in `docs/known-limitations.md`.

Use `vendor/moqtail/libs/moqtail-ts` first. Since moqtail `b5f87e8`, moqtail-ts gained a player,
the `<moqtail-video>` element, MSF/CMSF catalog parsing, ABR, buffer controllers and fast
switching.

## Layout

- `apps/web/src/shell/`: router, header bar, session and shared helpers for both pages.
- `apps/web/src/watch/`: the viewer (grid, discovery, timeline). `watch/testing.ts` holds the
  test fakes (`FakeClient`, `FakeView`, `settle()`, `installPopoverShim()`).
- `apps/web/src/publish/`: the publisher. Encoding runs in `worker.ts`; `protocol.ts` is the
  worker message contract.
- `*/elements/`: custom elements (`<multiview-*>`). Styles: Tailwind v4 + `styles.css`.
- `relay/`: relay config, certs, log and PID. Public docs: `docs/viewer.md`, `publisher.md`,
  `measurements.md`, `known-limitations.md`, `deployment.md`.
- `deploy/`: production image (`web/`), compose file and the edge's site file (`caddy/`);
  `docs/deployment.md` says how to run them.

## Conventions

- Every `.ts`, `.tsx`, `.mjs`, `.yaml` and `.yml` file starts with the Apache-2.0
  header (`Copyright 2026 The MOQtail Authors`); copy it from a neighbouring file, and keep it
  when rewriting a file.
- Name the demo `multiview`, one word, in code and docs: `Multiview*` classes, `multiview_*.ts`
  files, `<multiview-*>` elements. Use `mv` only as a prefix for CSS class names and IDs.
- Conventional commits (`type(scope): subject`), signed off (`git commit -s`), hooks on, never
  `--no-verify`.
- Branches are `<type>/<topic>` with a conventional commit type. Branch in this checkout (ask before
  switching its branch). To run independent plans in parallel, use git worktrees in
  `../<checkout>.wt/<topic>`, next to the main checkout (`.worktrees/` is not ignored). In each
  one, run `git submodule update --init --reference <main checkout>/vendor/moqtail`, then
  `npm run build:moqtail`, `npm install` and the tests. Remove it after its PR merges.
- Stage by explicit path. Never `git add -A`, `git add .`, `git add -f`, `git commit -a`, `git stash` or
  `git reset --hard`: they can take or destroy work that is not yours (uncommitted edits, other
  sessions' staged paths, ignored local files).
  Before committing, check that `git diff --cached --name-only` lists only your paths.
- Log through moqtail's `logger`.

## Commands

- `npm run build:moqtail`: build moqtail-ts into `vendor/moqtail/libs/moqtail-ts/dist` (run it
  first, and again after a submodule bump), then `npm install`.
- `npm test`, `npm run lint`, `npm run typecheck`, `npm run format`.
  Vitest runs one project per app with happy-dom; tests sit next to the source as `*.test.ts`.
- `npm run certs`: mkcert certificate in `relay/cert/` (once).
- `npm run brand-assets`: remake the icons and the Open Graph image in `apps/web/public/` from
  MOQtail's artwork and `scripts/og-card.html` (needs `rsvg-convert` and Chrome); commit them.
- `git config core.hooksPath scripts/git-hooks`: turn on the git hooks (once per clone; worktrees
  share it).
- `npm run relay` / `npm run relay -- stop`: build and start the relay (`relay/relay.yaml`,
  `127.0.0.1:4433`, log in `relay/relay.log`, PID in `relay/relay.pid`), or stop it by that PID.
- `npm run dev`: the one Vite app (`apps/web`, port 5173). Watch is at `/`; Publish is at
  `/publish`.
- Chrome needs `chrome://flags/#webtransport-developer-mode`. Dial the relay at `127.0.0.1`, not
  `localhost` (`localhost` resolves to `::1` first). Open the app at `http://localhost:5173`:
  Vite listens on `[::1]` only.
- Stop test servers by the PID recorded at start (`$!`), never by port. Run the port check as its
  own command; if anything already listens on the test ports, report it and stop.

## Claude Code setup

- `.claude/hooks/guard.sh` blocks edits under `vendor/` and the forbidden git commands above, also behind
  `git -C <dir>`; `git -c`, `--git-dir` and `--work-tree` are blocked. It
  matches the whole Bash command text: put a command that only mentions them in a script.
  It also blocks a forced push other than `--force-with-lease` (`--force`, `-f`, `+refspec`,
  `--mirror`), a push to a remote whose URL is not one of the local `claude.allowPush` values
  (exact `host/owner/repo` match), and any change to `claude.allowPush` or edit of `.git/config`.
  Only the user sets that value: `git config --add claude.allowPush <host>/<owner>/<repo>`.
- `.claude/hooks/after-edit.sh` runs prettier on each edited file (once `node_modules` exists) and
  fails when a file that needs the license header lacks it.
- `scripts/git-hooks/commit-msg` checks the subject (conventional, at most 72 characters) and the
  sign-off, and refuses AI attribution lines. `scripts/git-hooks/pre-commit` refuses staged paths
  and lines that name a local doc: the names come from the "Local docs" block of the local
  exclude file (`git rev-parse --git-path info/exclude`), never from a tracked file.
- Skills in `.claude/skills/`, started only by the user: `/stacked-prs` (merge a PR stack by
  fast-forward) and `/release` (draft release notes; stops before the tag).

## Rules

- Target long-term maintainability: no hacks, no workarounds, no shortcuts. If a task is hard, ask for help or a design review.
- Follow the best practices of each language: idiomatic TypeScript, idiomatic Bash. Avoid mixing paradigms.
- No MOQtail code changes in this work, in `vendor/` or any moqtail repository or fork: handle
  the problem in this repo.
- Confirm before outward-facing actions (pushes, PRs, merges, closing PRs, repo creation).
- Answer in `ASD-STE100` style: short, clear, complete, and correct. Avoid verbosity, repetition, and speculation.
