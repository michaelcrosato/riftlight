#!/usr/bin/env bash
# SessionStart hook (.claude/settings.json): install the dependencies in cloud sessions, say so when
# they are not what the lockfile asks for elsewhere, and print a one-line orientation that lands in
# Claude's context. Must stay fast and never fail.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || exit 0

if ! scripts/check.sh --deps >/dev/null 2>&1; then
  if [[ "${CLAUDE_CODE_REMOTE:-}" == "true" ]]; then
    npm ci --no-audit --no-fund >/tmp/session-start-install.log 2>&1 || echo "Dependency install failed; see /tmp/session-start-install.log"
  else
    scripts/check.sh --deps 2>&1
  fi
fi
# the caches of checks (scripts/check.sh): what is a week old goes, but for the file vitest knows by
# that the lockfile has changed and its cache is of no use
find .scratch/cache -type f -mtime +7 ! -name _metadata.json -delete 2>/dev/null

branch=$(git branch --show-current 2>/dev/null)
echo "Branch: ${branch:-detached}. The loop is in AGENTS.md: a claude/* branch, scripts/check.sh, push (which merges)."
exit 0
