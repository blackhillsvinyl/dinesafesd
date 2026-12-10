#!/bin/zsh
# Daily update for Wyoming's local health departments (Cheyenne-Laramie,
# Casper-Natrona, Teton). Their site refuses GitHub's cloud runners, so this
# runs on the always-on machine via launchd (see scripts/README-local-sync.md).
# It mirrors the "Update Inspection Data" workflow: wait for any GitHub data
# run to finish (single writer), read the last 7 days, run the Wyoming pin
# passes, commit the data and push (the push deploys the site).
#
# Runs in a dedicated clone (DINESAFE_SYNC_DIR, default ~/dinesafesd-sync) so
# it never touches a working copy. The whole body is a function so a
# `git reset` that updates this file mid-run cannot change what is running.

main() {
  set -u
  local DIR="${DINESAFE_SYNC_DIR:-$HOME/dinesafesd-sync}"
  local REPO="https://github.com/blackhillsvinyl/dinesafesd.git"
  export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
  local started=$(date +%s)
  echo "=== $(date '+%Y-%m-%d %H:%M:%S %Z') local departments sync ==="

  notify() { osascript -e "display notification \"$1\" with title \"DineSafeSD local sync\"" >/dev/null 2>&1 || true; }
  fail() { echo "FAILED: $1"; notify "Failed: $1"; exit 1; }

  # No network yet (e.g. just woke from sleep): retry every 15 min for an hour
  local tries=0
  until curl -s -m 20 -o /dev/null https://github.com; do
    (( ++tries > 4 )) && fail "no network connection for an hour"
    echo "No network; retrying in 15 min"
    sleep 900
  done

  [[ -d "$DIR/.git" ]] || git clone -q "$REPO" "$DIR" || fail "could not clone the repo"
  cd "$DIR" || fail "no sync directory"

  # One writer at a time: wait (up to 3 h) for any GitHub data run to finish
  local waited=0
  while [[ -n "$(gh run list -R blackhillsvinyl/dinesafesd --workflow=data-pipeline.yml --limit 10 --json status -q '.[]|select(.status!="completed")|.status' 2>/dev/null)" ]]; do
    (( waited >= 10800 )) && fail "a GitHub data run was still active after 3 hours"
    sleep 300; (( waited += 300 ))
  done

  git fetch -q origin main || fail "git fetch failed"
  git reset -q --hard origin/main
  git clean -qfd apps/web/public/data
  if [[ ! -d node_modules ]] || ! cmp -s package-lock.json node_modules/.package-lock-sync 2>/dev/null; then
    PUPPETEER_SKIP_DOWNLOAD=1 npm ci --silent >/dev/null 2>&1 || fail "npm ci failed"
    cp package-lock.json node_modules/.package-lock-sync
  fi

  cd services/data-pipeline
  npm run -s sync:local; local syncrc=$?
  # Pins for anything new (each pass only looks at unpinned Wyoming records)
  npm run -s verify:wy-points; npm run -s verify:wy-parcels; npm run -s verify:wy-numbers; npm run -s verify:wy-osm
  cd ../..

  git add apps/web/public/data docs/geo-unresolved-wy.md
  if git diff --cached --quiet; then
    echo "No data changes to publish"
  else
    git -c user.name="DineSafeSD local sync" \
      commit -q -m "data: scheduled update (wy local departments)"
    if ! git push -q origin HEAD:main; then
      # Someone pushed data meanwhile: merge at the data level, like the workflow
      git fetch -q origin main
      rm -rf /tmp/dinesafe-theirs; git worktree prune
      git worktree add -q /tmp/dinesafe-theirs origin/main || fail "worktree for merge failed"
      (cd services/data-pipeline && npm run -s merge:data -- /tmp/dinesafe-theirs/apps/web/public/data) || fail "data merge failed"
      git reset -q origin/main
      git add apps/web/public/data
      git -c user.name="DineSafeSD local sync" \
        commit -q -m "data: scheduled update (wy local departments, merged)"
      git checkout -q -- .
      git worktree remove --force /tmp/dinesafe-theirs
      git push -q origin HEAD:main || fail "push failed after merge"
    fi
    echo "Published"
  fi

  echo "Finished in $(( ($(date +%s) - started) / 60 )) min"
  if (( syncrc != 0 )); then
    notify "Some department data could not be read — see ~/Library/Logs/dinesafesd-local-sync.log"
    exit 1
  fi
}

main "$@"
