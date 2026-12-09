#!/usr/bin/env bash
# Rosin first on the AI Pool, with the brain kept loaded. Run as root on the FX705:
#   curl -fsSL https://tavernworks.dev/pool/priority/install.sh | bash
# What it does (old copies are kept beside the new ones as *.bak-<date>):
#  1. puts the priority door in /opt/ai-pool/priority and its service in systemd
#  2. updates the repo's start scripts in /opt/ai-pool (solo-moe, host, chain) so llama-server can
#     move behind the door; the hand-edited fx705-solo.sh only gets its --host/--port line patched;
#     and the control page, whose Stop now keeps the brain off until a Start
#  3. adds the brain-behind-door drop-in to every pool service (port 8190, 4 slots, restart always,
#     first call on the CPU, last for the OOM killer)
#  4. updates the Local AI gate, which marks Rosin's requests, and restarts it
#  5. restarts the running pool service behind the door and enables it at boot
# To undo: rm /etc/systemd/system/ai-pool-*.service.d/brain-behind-door.conf, systemctl disable --now
# ai-pool-priority, systemctl daemon-reload, then restart the pool service.
set -euo pipefail
SITE="${TAVERNWORKS_SITE:-https://tavernworks.dev}"
OPT=/opt/ai-pool
STAMP="$(date +%Y%m%d-%H%M%S)"
[ "$(id -u)" = 0 ] || { echo "!! Run this as root."; exit 1; }
command -v node >/dev/null || { echo "!! Node isn't installed (the gate needs it too)."; exit 1; }

get() {   # $1 = path on the site, $2 = file to write; keeps a backup of what was there
  local tmp; tmp="$(mktemp)"
  curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors "$SITE/$1?v=$STAMP" -o "$tmp" || { rm -f "$tmp"; echo "!! Couldn't download $SITE/$1"; exit 1; }
  [ -s "$tmp" ] || { rm -f "$tmp"; echo "!! $SITE/$1 came back empty"; exit 1; }
  if [ -f "$2" ] && ! cmp -s "$tmp" "$2"; then cp -p "$2" "$2.bak-$STAMP"; fi
  install -m "${3:-644}" "$tmp" "$2"; rm -f "$tmp"
}

echo ">> 1. The priority door"
mkdir -p "$OPT/priority"
get pool/priority/pool-priority.mjs "$OPT/priority/pool-priority.mjs"
node --check "$OPT/priority/pool-priority.mjs"
get pool/priority/ai-pool-priority.service /etc/systemd/system/ai-pool-priority.service

echo ">> 2. The pool's start scripts"
for s in fx705-solo-moe.sh fx705-host.sh fx705-chain.sh; do
  if [ -f "$OPT/$s" ]; then get "pool/m1/$s" "$OPT/$s" 755; bash -n "$OPT/$s"; echo "   updated $s"; fi
done
if [ -f "$OPT/fx705-solo.sh" ] && ! grep -q 'POOL_BRAIN_PORT' "$OPT/fx705-solo.sh"; then
  if grep -q -- '--host "$TS_IP" --port 8090' "$OPT/fx705-solo.sh"; then
    cp -p "$OPT/fx705-solo.sh" "$OPT/fx705-solo.sh.bak-$STAMP"
    sed -i 's#--host "$TS_IP" --port 8090#--host "${POOL_BRAIN_HOST:-$TS_IP}" --port "${POOL_BRAIN_PORT:-8090}"#' "$OPT/fx705-solo.sh"
    bash -n "$OPT/fx705-solo.sh"; echo "   patched fx705-solo.sh's address line (your other edits are untouched)"
  else
    echo "!! fx705-solo.sh has no --host \"\$TS_IP\" --port 8090 line to patch. Plain solo would clash with the door on"
    echo "   port 8090: use the tuned solo (ai-pool-solo-moe.conf) or change its --host/--port to"
    echo "   --host \"\${POOL_BRAIN_HOST:-\$TS_IP}\" --port \"\${POOL_BRAIN_PORT:-8090}\" by hand."
  fi
fi

if [ -f "$OPT/pool-coordinator.py" ]; then
  get pool/m3/pool-coordinator.py "$OPT/pool-coordinator.py" 755
  python3 -m py_compile "$OPT/pool-coordinator.py" && rm -rf "$OPT/__pycache__"
  systemctl restart pool-coordinator 2>/dev/null && echo "   control page updated (its Stop now keeps the brain off until you Start it)"
fi

echo ">> 3. The drop-in for every pool service"
for u in ai-pool-solo ai-pool-host ai-pool-chain; do
  mkdir -p "/etc/systemd/system/$u.service.d"
  get pool/priority/brain-behind-door.conf "/etc/systemd/system/$u.service.d/brain-behind-door.conf"
done
systemctl daemon-reload

echo ">> 4. The Local AI gate"
if [ -f /opt/local-ai-gate/server.mjs ]; then
  get local-ai/gate/server.mjs /opt/local-ai-gate/server.mjs
  node --check /opt/local-ai-gate/server.mjs
  systemctl restart local-ai-gate && echo "   gate restarted"
else
  echo "   (no gate in /opt/local-ai-gate; skipped)"
fi

echo ">> 5. The brain, behind the door"
ACTIVE=""
for u in ai-pool-solo ai-pool-host ai-pool-chain; do
  if [ "$(systemctl is-active "$u" || true)" = active ]; then ACTIVE="$u"; break; fi
done
mkdir -p /var/lib/ai-pool-priority
if [ -n "$ACTIVE" ]; then
  echo "$ACTIVE" > /var/lib/ai-pool-priority/last-unit
  systemctl stop "$ACTIVE"
else
  echo "   No pool service is running; the door will start ai-pool-solo once you pick a model, or start one yourself."
fi
systemctl enable ai-pool-priority >/dev/null 2>&1 || true
systemctl restart ai-pool-priority
if [ -n "$ACTIVE" ]; then
  systemctl enable "$ACTIVE" >/dev/null 2>&1 || true
  systemctl start "$ACTIVE"
  TS_IP="$(tailscale ip -4 | head -1)"
  echo ">> Waiting for $ACTIVE to load its model behind the door (a big one takes a few minutes)..."
  for i in $(seq 1 120); do
    if curl -s --max-time 3 "http://$TS_IP:8090/health" | grep -q '"ok"'; then echo ">> Ready."; break; fi
    sleep 5
  done
  curl -s --max-time 5 "http://$TS_IP:8090/pool-priority" | head -20 || true
fi
echo ">> Done. Watch it with: journalctl -fu ai-pool-priority"
