---
name: land
description: Take finished work from the working tree to main - check, commit, push; Autopilot opens the PR and merges it at once. Use when a change is done and should go out.
---

# Land

AGENTS.md *Loop*, from *Verify* on, step by step:

1. **Branch.** On the default branch, `git switch -c claude/<topic>`.
2. **Check.** `scripts/check.sh` until it passes. For a change that isn't trivial, have the `verifier`
   subagent look at it and act on what it finds.
3. **Commit** only the files of this change. The subject is a Conventional Commit, imperative, at most
   72 characters; the body says why when that isn't obvious.
4. **Push.** `git push -u origin HEAD`, which merges it. On a network error try again (2, 4, 8, 16 s).
   Not to be merged yet: push it as a branch that doesn't start with `claude/`, then
   `gh pr create --draft`; marking the PR ready merges it.
5. **Watch `main`.** `gh run list --workflow ci.yml --branch main --limit 3`, then
   `gh run watch <id> --exit-status`. Red: the merge is reverted, so land it again with a fix
   (`/fix-ci`).
