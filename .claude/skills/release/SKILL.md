---
name: release
description: Draft the notes of a GitHub release from the PRs merged since the last tag. Stops before it creates the tag or the release.
disable-model-invocation: true
---

# Draft a release

1. **Version.** Ask the user for the version, for example `v0.1.0`. The package files have no
   `version` field: do not make one up.
2. **Range.** `git describe --tags --abbrev=0 main` gives the last tag. With no tag, the range
   starts at the root commit.
3. **PRs.** `gh pr list --state merged --base main --limit 200 --json number,title,url,mergedAt`,
   kept to those merged after the last tag. Cross-check with `git log <tag>..main --format=%s`.
4. **Notes.** Write them to the scratchpad as `release-notes-<version>.md`:
   - a two- or three-sentence summary of what the demo can do now;
   - sections by commit type: Features (`feat`), Fixes (`fix`), Performance (`perf`),
     Documentation (`docs`), Other (`refactor`, `style`, `test`, `chore`, `ci`); one line per PR
     with its link;
   - the MOQtail pin: `git -C vendor/moqtail rev-parse HEAD`, linked to
     `https://github.com/moqtail/moqtail/commit/<sha>`;
   - a link to the known limitations.
5. **Links.** A release body is not in the repo tree, so relative links break. Use
   `https://github.com/<owner>/<repo>/blob/<version>/docs/<file>.md`. GitHub turns `#N` into a
   link to this repo's issue or PR N: write a number that is not this repo's (for example an
   upstream finding) as `\#N`.
6. **Local names.** The notes must not name the local docs: check them against the "Local docs"
   block of `$(git rev-parse --git-path info/exclude)`.
7. **Stop.** Show the notes and this command, and wait for the user's approval:
   `gh release create <version> --target main --title <version> --notes-file <file>`.
   It creates the tag and publishes the release.
