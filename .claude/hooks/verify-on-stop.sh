#!/usr/bin/env bash
# Stop hook (.claude/settings.json): before Claude ends a turn with unshipped work, run the checks and
# the nearest unit tests of what changed since they last passed (scripts/check.sh --fast: 10-20 s for a
# one-file change, nothing when nothing changed). Silent when they pass. When a step fails, block
# the stop and hand back every failing step with the end of its output.
#
# A fix is checked again; what was left as it is after a block is Claude's decision (it has said why)
# and stays, in later turns too, until a file changes. At most 3 blocks a turn, so it can never loop.
# Not while subagents are still working: the turn that ends the work is checked.
set -uo pipefail

input=$(cat)
field() { jq -r "$1" <<<"$input"; }
session=$(field '.session_id // "unknown"')
again=$(field '.stop_hook_active // false')
[[ "$(field '[.background_tasks[]? | select(.type == "subagent" or .type == "workflow" or .type == "teammate")] | length')" -gt 0 ]] && exit 0

# The checkout the session works in: `cwd` follows Claude into a worktree, CLAUDE_PROJECT_DIR stays.
# With `cwd` elsewhere (a scratch folder, another repository) it is the project's.
enter() { # a folder: go to the top of its checkout, if that has this check
  local top
  top=$([[ -n "$1" ]] && cd "$1" 2>/dev/null && git rev-parse --show-toplevel 2>/dev/null) || return 1
  grep -qs -e '--tree)' "$top/scripts/check.sh" || return 1
  cd "$top" || return 1
}
enter "$(field '.cwd // empty')" || enter "${CLAUDE_PROJECT_DIR:-.}" || exit 0

# Nothing to verify if the tree is clean and nothing is ahead of upstream (or, for a branch never
# pushed, of the remote default branch).
ahead=$(git rev-list --count '@{upstream}..HEAD' 2>/dev/null || git rev-list --count 'origin/HEAD..HEAD' 2>/dev/null || git rev-list --count 'origin/main..HEAD' 2>/dev/null || echo 0)
[[ -z "$(git status --porcelain 2>/dev/null)" && "$ahead" == 0 ]] && exit 0

# Blocks this turn, and the files as they were at the last one.
state="${TMPDIR:-/tmp}/claude-stop-hook-$session"
read -r blocks blocked < <(cat "$state" 2>/dev/null || echo 0)
[[ "$again" == true ]] || blocks=0
files=$(scripts/check.sh --tree 2>/dev/null) # empty when git can't take them in: the check says why
if (( blocks >= 3 )) || [[ -n "$files" && "${blocked:-}" == "$files" ]]; then exit 0; fi

if output=$(scripts/check.sh --fast 2>&1); then
  rm -f "$state"
  exit 0
fi
echo "$((blocks + 1)) $files" >"$state"
# the end of the output repeats each failing step (`✘ <step> failed:` and its last lines)
problems=$(awk '/^✘ / { on = 1 } on' <<<"$output" | tail -n 130)
jq -n --arg problems "${problems:-$(tail -n 40 <<<"$output")}" '{
  decision: "block",
  reason: ("scripts/check.sh --fast fails on your changes. Fix it before finishing; if it is not your change'"'"'s doing, say so and stop.\n\n" + $problems)
}'
