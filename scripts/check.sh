#!/usr/bin/env bash
# Single entry point for every quality gate: agents, the Stop hook and CI all run this.
#
#   scripts/check.sh            everything: what CI's check job runs
#   scripts/check.sh --fast     the Stop hook: lint, types, and the checks and the nearest unit tests of
#                               what changed (scripts/affected.mjs), all side by side; no build
#   scripts/check.sh --passed   whether everything passed on exactly these files (exit 1 if not): the
#                               verifier and the Stop hook don't repeat it
#   scripts/check.sh --tree     an id of the files as they are, committed or not
#   scripts/check.sh --deps     whether node_modules holds what package-lock.json asks for
#
# What changed is counted from where the branch left origin's default branch, or from the files that last
# passed here if that is less. Quiet on success: a line per step. Every step that fails is reported,
# its problems at the end of the output. A pass counts for the files it saw: one that changes while it
# runs fails it.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

# The files as they are (new ones too, ignored ones not) as a git tree: the same content, the same id.
files_now() {
  local index said tree
  index=$(mktemp)
  cp -p "$(git rev-parse --git-path index)" "$index" # -p: git trusts file times less right after the index's
  # a file git can't take in (unreadable, a repository without a commit) would leave out every change
  if ! said=$(GIT_INDEX_FILE=$index git add --all 2>&1) || ! tree=$(GIT_INDEX_FILE=$index git write-tree); then
    rm -f "$index"
    printf '✘ git cannot take in the files as they are:\n%s\n' "$said" >&2
    return 1
  fi
  rm -f "$index"
  echo "$tree"
}
# What last passed in this checkout: `full <tree>` or `fast <tree>`, then the tools it had to do without
# (each worktree has its own).
passed=$(git rev-parse --git-path check-passed)
# npm keeps what it installed in node_modules/.package-lock.json.
deps() {
  local missing
  missing=$(jq -rn --slurpfile want package-lock.json --slurpfile have node_modules/.package-lock.json \
    '$want[0].packages | to_entries[] | select(.key != "" and (.value.optional | not) and $have[0].packages[.key].version != .value.version) | "\(.key | sub(".*node_modules/"; "")) \(.value.version)"' 2>/dev/null || echo "node_modules")
  [[ -z "$missing" ]] || { echo "✘ not installed as package-lock.json has it: $(head -n 3 <<<"$missing" | paste -sd, -). Run: npm ci"; return 1; }
}

mode=full
case "${1:-}" in
  '') ;;
  --fast) mode=fast ;;
  --tree) files_now; exit ;;
  --deps) deps; exit ;;
  --passed)
    now=$(files_now)
    read -r how tree without < <(cat "$passed" 2>/dev/null) || true
    if [[ "${how:-} ${tree:-}" == "full $now" ]]; then echo "✔ scripts/check.sh passed on exactly these files${without:+ (without $without: not installed here)}"; exit 0; fi
    echo "scripts/check.sh has not passed on these files: run it"; exit 1 ;;
  *) echo "scripts/check.sh [--fast | --passed | --tree | --deps]" >&2; exit 2 ;;
esac
deps
now=$(files_now)

# ---------- The runner: steps start side by side, their output is shown when all have ended ----------
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
names=() pids=() failed=() missing=() ran=0
step() { # name, command...
  local name=$1
  shift
  "$@" >"$logs/$name" 2>&1 &
  names+=("$name") pids+=("$!")
}
title() { if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::group::$1"; else echo "▶ $1"; fi; }
finish() { # wait for every step; CI prints what each said, else its last line will do (`verdict` says what failed)
  local i
  for i in "${!pids[@]}"; do
    if ! wait "${pids[i]}"; then failed+=("${names[i]}"); fi
    if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
      title "${names[i]}"
      cat "$logs/${names[i]}"
      echo "::endgroup::"
    else title "${names[i]}$(sed '/^[[:space:]]*$/d; s/^[[:space:]]*/  /' "$logs/${names[i]}" | grep -vE '^  (Start at|Duration)' | tail -n 1 | cut -c1-160)"; fi
  done
  ran=$((ran + ${#pids[@]}))
  names=() pids=()
}
verdict() { # stop here if a step failed: each one's last lines again, so the end of the output says why
  [[ ${#failed[@]} -eq 0 ]] && return
  local name
  for name in "${failed[@]}"; do
    printf '\n✘ %s failed:\n' "$name"
    tail -n 40 "$logs/$name"
  done
  exit 1
}

# ---------- The steps ----------
files_named() { git ls-tree -r -z --name-only "$now" | grep -z "$1"; } # the files here, committed or not
json_files() {
  local f bad=0
  while IFS= read -r -d '' f; do jq empty "$f" >/dev/null || { echo "Invalid JSON: $f"; bad=1; }; done < <(files_named '\.json$')
  return $bad
}
shell_files() { files_named '\.sh$' | xargs -0 shellcheck; }
npm_run() { npm run --silent "$@"; }
# Generated models must match their generator (not stale, not hand-edited). Compares against the
# files here, so it also passes before a regenerated model is committed.
assets_unchanged() {
  local before
  before=$(cd public/assets && sha256sum -- * | sort)
  npm_run assets >/dev/null
  if [[ "$(cd public/assets && sha256sum -- * | sort)" != "$before" ]]; then
    echo "public/assets did not match scripts/generate-assets.mjs; regenerated it. Review and commit:"
    git status --short public/assets
    return 1
  fi
}
with() { # tool, step, command...: a step whose tool may not be installed (CI has them all)
  if command -v "$1" >/dev/null; then step "${@:2}"; else missing+=("$1"); fi
}
quick() { # start one of the quick steps
  case "$1" in
    json) step json json_files ;;
    shell) with shellcheck shell shell_files ;;
    actions) with actionlint actions actionlint ;;
    # every clip, texture and model: exit 1 on problems, warnings are fine
    anim | tex | model) step "$1" npm_run "$1" -- check ;;
    lint) step lint npm_run lint ;;
    types) step types npm_run typecheck ;;
    assets) step assets assets_unchanged ;;
  esac
}

if [[ $mode == full ]]; then
  for s in json shell actions anim tex model lint types assets; do quick "$s"; done
  finish
  verdict # seconds, not minutes, to learn of a type error
  step build npm_run build
  title tests
  # CI: the first part; the browser jobs with time to spare run the rest (`TEST_PARTS`, scripts/e2e.mjs)
  part=()
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then part=(-- --shard=1/4); fi
  npm_run test "${part[@]}" 2>&1 | tee "$logs/tests" || failed+=(tests)
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::endgroup::"; fi
  ran=$((ran + 1))
  finish
else
  # the smaller change: since the branch left origin's default branch, or since the last pass here
  since='' changed=()
  for base in "$(git merge-base HEAD origin/HEAD 2>/dev/null || git merge-base HEAD origin/main 2>/dev/null || true)" "$(cut -d' ' -f2 "$passed" 2>/dev/null || true)"; do
    if [[ -z "$base" ]] || ! git cat-file -e "$base" 2>/dev/null; then continue; fi
    mapfile -d '' -t files < <(git diff-tree -r -z --name-only --no-renames "$base" "$now")
    if [[ -z "$since" || ${#files[@]} -lt ${#changed[@]} ]]; then since=$base changed=("${files[@]}"); fi
  done
  if [[ -z "$since" ]]; then echo "✘ --fast needs a commit to compare with (origin's default branch): run scripts/check.sh" >&2; exit 1; fi
  if [[ ${#changed[@]} -eq 0 ]]; then echo "✔ nothing changed since ${since:0:7}"; exit 0; fi
  mapfile -t plan < <(node scripts/affected.mjs --since "$since" "${changed[@]}" 2>"$logs/why")
  tests=()
  quick json
  for line in "${plan[@]}"; do
    if [[ "$line" == "test all" ]]; then tests=(all); elif [[ "$line" == "test "* ]]; then tests+=("${line#test }"); else quick "$line"; fi
  done
  [[ ${#tests[@]} -gt 0 ]] || failed+=(why)
  if [[ "${tests[*]}" == all ]]; then tests=(); fi
  step tests node_modules/.bin/vitest run "${tests[@]}"
  finish
  echo "Unit tests: $(cat "$logs/why") (${#changed[@]} file(s) changed since ${since:0:7})"
fi
verdict

after=$(files_now)
if [[ "$after" != "$now" ]]; then
  printf '\n✘ Files changed while the check ran, so it says nothing about them. Run it again:\n'
  git diff-tree -r --name-only --no-renames "$now" "$after" | head -n 20
  exit 1
fi
echo "$mode $now ${missing[*]}" >"$passed"
echo "✔ scripts/check.sh${1:+ $1} passed ($ran steps${missing:+; not checked, no ${missing[*]} here})"
