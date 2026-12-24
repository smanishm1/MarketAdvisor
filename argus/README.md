# Argus

Paper-trading desk for Windows with an optional Claude analyst. Simulated money only; there is no broker connection. See `Read me first.txt` for how it works.

## Running from this repo

The bundled Node runtime (94 MB) is not in Git. Before the first start, get `node.exe` v24.22.3 for Windows x64 from https://nodejs.org/dist/v24.22.3/win-x64/ and save it as `app/runtime/node.exe`. Then double-click `Start Argus.cmd`.

To turn on the analyst, run `Connect Claude Analyst.cmd` and paste your own Claude API key. Windows encrypts it under `%LOCALAPPDATA%\Argus`, outside this folder. Never commit a key.

## Changes from the original download

- The daily spending limit is also checked between the calls of one report, not only before it starts.
- No scheduled reports run on regular full-day NYSE holidays.

## Tests

From `app`: `runtime\node.exe --test tests/argus.test.mjs` (offline, about 4 minutes).
