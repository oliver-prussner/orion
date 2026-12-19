#!/usr/bin/env bash
# Checks the committed migrations against a base branch (D-034):
#   1. every drizzle/NNNN_*.sql has a unique number and the numbers run 0000, 0001, ... with no gap;
#   2. the journal (drizzle/meta/_journal.json) lists exactly those files, in order;
#   3. no migration that already exists on the base branch was changed, renamed or removed
#      (an applied migration is never edited: add a new one instead);
#   4. no new migration reuses a number that the base branch already has under another name.
# Usage: scripts/db/check-migrations.sh [base-ref]   (default origin/main)
set -euo pipefail
base=${1:-origin/main}
problems=0
err() { echo "::error::$*"; problems=1; }

mapfile -t files < <(ls drizzle/*.sql | sort)
expected=0
for f in "${files[@]}"; do
  name=$(basename "$f" .sql)
  num=${name%%_*}
  if ! [[ $num =~ ^[0-9]{4}$ ]]; then err "$f: migration names start with four digits."; continue; fi
  if [ "$((10#$num))" -ne "$expected" ]; then err "$f: expected number $(printf '%04d' "$expected") (numbers must run without gaps or duplicates)."; fi
  expected=$((10#$num + 1))
done

# 2. Journal matches the files.
journal_tags=$(node -e 'const j=require("./drizzle/meta/_journal.json");console.log(j.entries.map(e=>e.tag).join("\n"))')
file_tags=$(printf '%s\n' "${files[@]}" | sed 's|drizzle/||; s|\.sql$||')
if [ "$journal_tags" != "$file_tags" ]; then
  err "drizzle/meta/_journal.json does not list the migration files in order. Regenerate with npm run db:generate instead of editing by hand."
  diff <(echo "$journal_tags") <(echo "$file_tags") || true
fi

# 3 and 4. Compare with the base branch.
if git rev-parse --verify -q "$base" >/dev/null; then
  while IFS= read -r basefile; do
    [ -n "$basefile" ] || continue
    if [ ! -f "$basefile" ]; then
      err "$basefile exists on $base but not here. Applied migrations are never renamed or removed; merge $base and add a new migration."
    elif ! git diff --quiet "$base" -- "$basefile"; then
      err "$basefile differs from $base. Applied migrations are never edited; add a new migration instead."
    fi
    basenum=$(basename "$basefile" | cut -c1-4)
    for f in "${files[@]}"; do
      if [ "$(basename "$f" | cut -c1-4)" = "$basenum" ] && [ "$f" != "$basefile" ]; then
        err "$f reuses number $basenum, which $base already uses for $(basename "$basefile"). Renumber this migration to the next free number and regenerate its snapshot."
      fi
    done
  done < <(git ls-tree -r --name-only "$base" -- drizzle | grep '\.sql$' | sort)
else
  echo "Base ref $base not found; skipped the comparison with the base branch."
fi

if [ "$problems" -eq 0 ]; then echo "Migrations check passed: ${#files[@]} files, numbers contiguous, journal in step, none changed against $base."; fi
exit $problems
