#!/usr/bin/env bash
# Merges one pull request into main safely without waiting for a second full CI
# run after bringing the branch up to date (D-046, refines D-034).
#
#   scripts/merge-pr.sh <pr-number>
#   DRY_RUN=1 scripts/merge-pr.sh <pr-number>   (checks only: no push, no merge)
#
# 1. Refuses while a CI run or migration rehearsal on main is queued or running,
#    or when main's last CI run failed: one merge at a time, main never left red.
# 2. Refuses unless every check on the PR's head commit passed.
# 3. If the branch is behind main, merges main into it in a throwaway worktree,
#    stops on any conflict, and runs the fast gate on the merged tree: migration
#    and decision numbers, migrations match the schema, lint, type check and the
#    unit and integration tests (about 2 minutes). Pushes the merge commit.
# 4. Merges through the GitHub API, pinned to the commit it checked, so a push
#    in between makes the merge fail instead of landing untested code.
# Main's own CI (including the end-to-end tests) then runs on the merge as usual.
set -euo pipefail

pr="${1:?usage: scripts/merge-pr.sh <pr-number>}"
repo="${ORION_REPO:-oliver-prussner/orion}"
root="$(git rev-parse --show-toplevel)"

main_busy() {
  gh api "repos/$repo/actions/runs?branch=main&per_page=20" \
    --jq '[.workflow_runs[] | select((.name == "CI" or .name == "Migrate database") and (.status != "completed"))] | length'
}
main_last_ci() {
  gh api "repos/$repo/actions/runs?branch=main&per_page=20" \
    --jq '[.workflow_runs[] | select(.name == "CI" and .status == "completed")][0].conclusion // "none"'
}

if [ "$(main_busy)" != "0" ]; then echo "main has a CI run or migration rehearsal in progress; try again when it finishes." >&2; exit 1; fi
last="$(main_last_ci)"
if [ "$last" != "success" ] && [ "$last" != "none" ]; then echo "main's last CI run ended '$last'; fix main first." >&2; exit 1; fi

read -r state draft head_ref head_sha < <(gh api "repos/$repo/pulls/$pr" --jq '"\(.state) \(.draft) \(.head.ref) \(.head.sha)"')
[ "$state" = "open" ] || { echo "PR $pr is $state." >&2; exit 1; }
[ "$draft" = "false" ] || { echo "PR $pr is a draft." >&2; exit 1; }

checks_ok() {
  local sha="$1"
  local summary
  summary="$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100" --jq '[.check_runs[] | select(.app.slug != "vercel") | .conclusion // "pending"] | group_by(.) | map("\(.[0])=\(length)") | join(" ")')"
  echo "checks on ${sha:0:7}: ${summary:-none}"
  [ -n "$summary" ] && ! grep -qvE '^(success|skipped|neutral)=' <<<"$(tr ' ' '\n' <<<"$summary")"
}
git -C "$root" fetch -q origin main "$head_ref"
# A head that only merged main in (for example after an earlier run of this script
# stopped) has no checks of its own: GitHub runs none while the PR conflicts. Then the
# last commit with checks along its first parents counts; the fast gate below covers
# the combination with main.
checked_sha="$head_sha"
for _ in 1 2 3 4 5; do
  has="$(gh api "repos/$repo/commits/$checked_sha/check-runs" --jq '.total_count')"
  [ "$has" != "0" ] && break
  [ "$(git -C "$root" rev-list --parents -n 1 "$checked_sha" 2>/dev/null | wc -w)" -gt 2 ] || break
  checked_sha="$(git -C "$root" rev-parse "$checked_sha^1")"
done
checks_ok "$checked_sha" || { echo "Not every check on the PR's head passed." >&2; exit 1; }

main_sha="$(git -C "$root" rev-parse origin/main)"
merge_sha="$head_sha"

if ! git -C "$root" merge-base --is-ancestor "$main_sha" "$head_sha"; then
  work="$(mktemp -d)"
  trap 'git -C "$root" worktree remove --force "$work" >/dev/null 2>&1 || true' EXIT
  git -C "$root" worktree add -q --detach "$work" "$head_sha"
  cd "$work"
  if ! git merge -q --no-edit "$main_sha"; then echo "Merging main into $head_ref conflicts; resolve it on the branch." >&2; exit 1; fi
  ln -s "$root/node_modules" node_modules
  echo "Fast gate on the merged tree..."
  scripts/db/check-migrations.sh origin/main
  npm run --silent db:check
  npm run --silent lint
  npm run --silent typecheck
  npm test --silent
  if [ "${DRY_RUN:-}" = "1" ]; then echo "Dry run: the merged tree passed the fast gate; nothing pushed or merged."; exit 0; fi
  [ "$(git -C "$root" ls-remote origin refs/heads/main | cut -f1)" = "$main_sha" ] || { echo "main moved during the check; run the script again." >&2; exit 1; }
  git push -q origin "HEAD:$head_ref"
  merge_sha="$(git rev-parse HEAD)"
  cd "$root"
fi

if [ "${DRY_RUN:-}" = "1" ]; then echo "Dry run: the branch already contains main; nothing merged."; exit 0; fi
# Main may have moved while the gate ran; then start again.
[ "$(git -C "$root" ls-remote origin refs/heads/main | cut -f1)" = "$main_sha" ] || { echo "main moved during the check; run the script again." >&2; exit 1; }
# After a push GitHub needs a few seconds to see the new head and recompute mergeability.
for _ in $(seq 1 30); do
  read -r seen mergeable < <(gh api "repos/$repo/pulls/$pr" --jq '"\(.head.sha) \(.mergeable)"')
  [ "$seen" = "$merge_sha" ] && [ "$mergeable" = "true" ] && break
  sleep 3
done
gh api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=merge -f sha="$merge_sha" --jq '"merged: \(.merged) \(.sha)"'
echo "Wait for main's CI on the merge before the next merge (the script refuses until it finishes)."
