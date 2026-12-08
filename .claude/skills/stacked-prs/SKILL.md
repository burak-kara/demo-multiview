---
name: stacked-prs
description: Merge a stack of pull requests by fast-forwarding main, so the commit IDs of the PRs above stay valid, then clean up the merged branches.
disable-model-invocation: true
---

# Merge stacked PRs

GitHub's "Rebase and merge" and "Squash and merge" give new commit IDs, which breaks every PR
stacked above. Fast-forward `main` to the top PR's head instead: GitHub then marks each PR merged
whose head lands in its base.

1. **Repo.** `gh repo view --json nameWithOwner -q .nameWithOwner`. Do not hardcode the owner.
2. **Stack.** `gh pr list --state open --json number,title,headRefName,baseRefName,headRefOid`.
   Order the PRs from `main` up, and check that each base is the head of the PR below. Show the
   stack and ask the user which PRs to merge.
3. **Rebase only in a throwaway clone.** If a PR needs a rebase or a conflict fix, do it in a
   clone in the scratchpad, never in the user's checkout (another session can be using it). Make
   the clone with `gh repo clone <owner>/<repo> <dir>`: the push guard refuses a clone whose
   origin is a local path. Push the result with `--force-with-lease`, after the user approves.
4. **Check.** In the throwaway clone, at the top PR's head: `npm run build:moqtail`, `npm install`,
   `npm test`, `npm run typecheck`, `npm run lint`. Check that the head is a fast-forward of
   `main`: `git merge-base --is-ancestor origin/main <top-sha>`.
5. **Retarget.** `gh pr edit <N> --base main` for every PR to merge.
6. **Pin.** `git ls-remote origin refs/heads/<head>` must equal each PR's `headRefOid`.
7. **Push, after the user confirms.** `git push origin <top-sha>:refs/heads/main`, with no force:
   git refuses it if it is not a fast-forward.
8. **Verify.** `gh pr view <N> --json state` is `MERGED` for every merged PR.
9. **Clean up.**
   - Ask before you delete remote branches.
   - Leave the local checkout alone if it has uncommitted changes or another session uses it;
     report what is left instead.
   - Otherwise: `git switch main`, `git pull --ff-only`, and `git branch -D <head>` for each
     merged PR (its state is `MERGED`), then `git fetch --prune`.
