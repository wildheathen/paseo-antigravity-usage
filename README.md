# Antigravity usage for Paseo

*In memory of Renato Balestra, who aimed true. May his arrows still be flying.*

Shows your Antigravity quota in Paseo under **Usage**: weekly and 5-hour limits for each model
group, with reset times.

Unofficial. Not affiliated with Google or Paseo. It only reads.

## How it works
The plugin runs this on the daemon machine and reads the JSON:

```bash
agy --output-format json --print-timeout 15s -p /usage
```

The quota updates only while you use an Antigravity agent in Paseo, and once after startup. In
between, Paseo gets the last answer and `agy` is not started.

On agy 1.5.18 the answer reports no model turns and no tokens. That output format is not described
in the documentation we read, so an `agy` update can change it. The plugin then shows an error.

Older versions might treat `/usage` as a prompt and spend quota, so below 1.5.18 the plugin only
runs `agy --version`.

## Requirements
- Paseo 0.11 or later (tested on 0.18.0)
- [Antigravity CLI](https://antigravity.google/docs/cli/install) 1.5.18 or later, signed in
- Windows, macOS or Linux. Only Windows has been tested.

## Add it to Paseo
Enable plugins in **Settings > Plugins**, then run on the daemon machine:

```bash
paseo plugin install github:wildheathen/paseo-antigravity-usage
```

Plugins are trusted code without a sandbox: they can access files, processes, credentials and the
network of the daemon machine. Read the code first. All of it is in `index.server.ts` and
`server/`.

## Privacy
The plugin does not read or store tokens and sends no data anywhere itself. `agy` contacts Google
with the sign-in it already has.

## Options
| Environment variable of the daemon | Use |
|---|---|
| `ANTIGRAVITY_USAGE_CLI` | Full path of `agy`, if it is not in the default folder or on `PATH` |

## Troubleshooting
| What you see | What to do |
|---|---|
| No Antigravity card | `agy` was not found. Check `agy --version`, or set the variable above and restart Paseo. |
| Error asking to sign in, or timeout | Run `agy` in a terminal and sign in. |
| Update agy | Run `agy update`. |
| Unrecognized output | The output format changed. Open an issue. |
| Still the old result after a fix | Use an Antigravity agent, or restart Paseo. |

## Develop
```bash
npm install
npm test
npm run typecheck
```

## License
Copyright (C) 2026 wildheathen. Released under the [GNU General Public License v3.0](LICENSE),
without any warranty.
