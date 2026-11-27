# Paseo plugin: Antigravity quota

## Purpose
Show in Paseo under **Usage** the Antigravity quota that `agy` reports: weekly and 5-hour limits
for each model group, with reset times. Shareable later, only with the author's consent.

## Approach
Run `agy --output-format json --print-timeout 15s -p /usage` on the daemon machine and read
`command.data.groups[].buckets[]`. Observed on agy 1.5.18: no turns, no tokens. Rejected: calling
Google endpoints with the user's tokens; scraping the interactive panel.

## Rules
- Read only. No token is read or stored.
- An older `agy` could treat `/usage` as a prompt and spend quota, so nothing but `--version` is run
  below 1.5.18.
- Unknown output shows an error, never invented numbers.
- Fixed error texts: command output is never echoed.
- No card if `agy` is not found. A reset time at or before 1970 is omitted.
- Native Windows, macOS and Linux; only Windows is tested.
