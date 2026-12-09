# AI Pool priority door: Rosin first, the brain always loaded

Sheamus, Dec 9: "Rosin needs to respond much faster. Ensure that Rosin has always top priority for the
AI server. Quicken its response times. And ensure the pool model is always loaded and ready for Rosin."

`pool-priority.mjs` takes over the brain's address (the FX705's tailnet IP, port 8090) and llama-server
moves behind it to `127.0.0.1:8092`. Nobody changes an address: the gate, the Verrowen narrator, the
burn bot and SwarmBench all keep using `:8090`.

## What it does

- **Rosin first.** The gate marks Rosin's requests with `X-Pool-Lane` (`rosin` for its page,
  `rosin-discord` for Discord, `rosin-job` for its side jobs like looking at OBS). They start the moment
  they arrive. Everyone else goes one at a time, and waits while Rosin talks plus 4 seconds after (Rosin
  often asks again straight away). Nobody waits more than a minute.
- **Rosin cuts in.** Another caller's request that is still reading its prompt (nothing sent back yet)
  steps back for Rosin and starts again after. Its caller never sees it. At most twice, and only in a
  request's first 30 seconds.
- **Rosin keeps its seat.** llama-server runs 4 slots sharing one context (`--parallel 4 --kv-unified`).
  Rosin is pinned to slot 0, Discord to 1, side jobs to 2, everyone else to 3. What Rosin's slot has
  already read (its instructions and the chat so far) stays there, so each turn only reads the newest
  lines instead of the whole prompt again. This is the biggest speed-up.
- **Always loaded.** The pool services restart on any exit (`Restart=always`), get the CPU and disk first
  (`Nice=-10`, `CPUWeight=1000`) and are the last thing the kernel kills for memory. The door nudges the
  brain after 2 idle minutes (never on Rosin's slot), restarts the pool service if llama-server stops
  answering for 3 minutes past loading, and starts the last one again if none has run for 5 minutes.
  Stop on the control page keeps it off on purpose (it writes `/root/ai-pool/pool-off`); Start lets the door
  look after it again.

## Install (FX705, as root)

```sh
curl -fsSL https://tavernworks.dev/pool/priority/install.sh | bash
```

It installs the door, updates the start scripts in `/opt/ai-pool` (the hand-edited `fx705-solo.sh` only
gets its address line patched), adds `brain-behind-door.conf` to every pool service, updates and restarts
the Local AI gate, then restarts the running pool service behind the door and enables it at boot. Old
files are kept as `*.bak-<date>`.

## Checking it

```sh
curl -s http://$(tailscale ip -4 | head -1):8090/pool-priority   # lanes, queue, Rosin's waits and first-byte times
journalctl -fu ai-pool-priority
```

`rosinSeat: true` means Rosin has its own slot. `rosin[].firstByteMs` is how long each Rosin reply took
to start, waiting included.

## Settings

Environment on `ai-pool-priority.service` (with `systemctl edit ai-pool-priority`):
`POOL_LOW_AT_ONCE` (1), `POOL_ROSIN_HOLD_MS` (4000), `POOL_LOW_MAX_WAIT_MS` (60000),
`POOL_PREEMPT=off`, `POOL_WARM_MS` (120000, 0 = off), `POOL_WATCHDOG=off`.
`POOL_SLOTS` lives in the pool services' drop-in.

## Undo

```sh
rm /etc/systemd/system/ai-pool-*.service.d/brain-behind-door.conf
systemctl disable --now ai-pool-priority
systemctl daemon-reload
systemctl restart ai-pool-solo   # or whichever pool service you run
```
