# Changelog

All notable changes to this plugin are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed
- The quota is read only while Antigravity is in use: an Antigravity agent has a turn running, or was created or had a turn in the last 30 minutes. The quota is also read once when Paseo starts. The rest of the time the Usage panel shows the last reading with the time it was taken, and `agy` is not started, so its background updater no longer opens a console window every few minutes.
- Requires Paseo 0.14 or later.

### Fixed
- A quota reading that times out always ends, even if `agy` does not close.

## [0.1.0] - 2026-11-27

### Added
- Antigravity quota (weekly and 5-hour windows for each model group) in the Paseo Usage panel, read with `agy /usage`.
