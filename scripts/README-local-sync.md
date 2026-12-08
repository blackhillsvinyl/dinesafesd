# Wyoming local departments: daily sync on the always-on machine

Cheyenne-Laramie, Casper-Natrona and Teton County publish on a site that refuses
GitHub's cloud runners, so the GitHub "Update Inspection Data" workflow skips them.
`scripts/local-departments-sync.sh` does their daily update from the always-on machine.

- Schedule: launchd, `~/Library/LaunchAgents/com.dinesafesd.local-sync.plist`, daily 10:30
  local time. A run missed while the machine slept starts on wake.
- Log: `~/Library/Logs/dinesafesd-local-sync.log`. Failures also raise a macOS notification.
- Works in a dedicated clone (`~/dinesafesd-sync`), never a working copy.
- Waits for any GitHub data run to finish first (the data store has one writer).
- Pace: one request every 10 s; any refusal (403/429) stops the run for the day.

Run now: `launchctl kickstart gui/$(id -u)/com.dinesafesd.local-sync`
Turn off: `launchctl bootout gui/$(id -u)/com.dinesafesd.local-sync`
