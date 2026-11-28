# Antigravity usage

Shows Antigravity quota under Usage: weekly and 5-hour limits for each model group, with reset
times.

## How it works

It runs the `/usage` command of the Antigravity CLI on the daemon machine in non-interactive mode
and reads the JSON answer. It is unofficial and only reads.

The quota updates only while you use an Antigravity agent in Paseo, and once after startup.

## Setup

You need Paseo 0.11 or later and Antigravity CLI 1.5.18 or later, signed in. It is written for
Windows, macOS and Linux. Only Windows has been tested.

## Data and limits

The plugin does not read or store tokens, and sends no data anywhere itself. The command contacts
Google with your existing sign-in. A CLI update can change the output and stop the plugin.
