@AGENTS.md

## Claude Code

- The Stop hook runs `scripts/check.sh --fast` when a turn ends with unshipped work and hands back what
  fails. It doesn't see a subagent's work: one that writes code gets a worktree of its own and runs
  that check before it reports.
- Independent streams of work and wide searches go to subagents, so the main context stays small.
- Subagent: `verifier` checks a finished change. Skills: `/land` (check, commit, push: it merges),
  `/fix-ci` (a red CI run).
