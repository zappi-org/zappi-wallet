#!/usr/bin/env bash
# Local cdk-mintd with the fakewallet backend (fake lightning, no real funds).
#
#   ./scripts/fakemint-dev.sh up       # start the mint on 127.0.0.1:8085 (waits for /v1/info)
#   ./scripts/fakemint-dev.sh status   # print mint info
#   ./scripts/fakemint-dev.sh logs
#   ./scripts/fakemint-dev.sh down     # stop, keep data
#   ./scripts/fakemint-dev.sh reset    # stop and delete the mint database
#
# Point the wallet at http://localhost:8085 (works in `bun run dev` only: the deployed
# CSP connect-src allows https/wss, not http://localhost). Fakewallet pays invoices
# automatically. Overrides: FAKEMINT_IMAGE, FAKEMINT_PORT.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${FAKEMINT_IMAGE:-cashubtc/mintd:0.18.3}"
PORT="${FAKEMINT_PORT:-8085}"
NAME=zappi-fakemint
DATA="$APP_DIR/.fakemint.local"             # gitignored (*.local)
# Fixed throwaway mnemonic so the mint keys are stable across resets. Test use only.
MNEMONIC="abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
MINTD=(docker run --rm -v "$DATA:/data" -e "CDK_MINTD_MNEMONIC=$MNEMONIC" --entrypoint cdk-mintd "$IMAGE" -w /data)

case "${1:-}" in
  up)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    mkdir -p "$DATA"; chmod a+rwx "$DATA"
    cp "$APP_DIR/scripts/fakemint/config.toml" "$DATA/config.toml"
    # config init fails on an already initialised database; that is fine on a re-up.
    "${MINTD[@]}" config init --new-mint --file /data/config.toml >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -p "127.0.0.1:$PORT:8085" -v "$DATA:/data" \
      -e "CDK_MINTD_MNEMONIC=$MNEMONIC" --entrypoint cdk-mintd "$IMAGE" -w /data --enable-logging >/dev/null
    for _ in $(seq 1 60); do
      curl -fs -m 2 "http://localhost:$PORT/v1/info" >/dev/null 2>&1 && { echo "fakemint up: http://localhost:$PORT"; exit 0; }
      sleep 0.5
    done
    docker logs "$NAME" 2>&1 | tail -n 20; echo "fakemint did not come up" >&2; exit 1 ;;
  status) curl -fs -m 3 "http://localhost:$PORT/v1/info" ;;
  logs)   docker logs -f "$NAME" ;;
  down)   docker rm -f "$NAME" >/dev/null 2>&1 || true ;;
  reset)  docker rm -f "$NAME" >/dev/null 2>&1 || true
          # data is written by root inside the container, so delete it from inside one
          [ -d "$DATA" ] && docker run --rm -v "$DATA:/data" --entrypoint sh "$IMAGE" -c 'rm -rf /data/* /data/.[!.]*' 2>/dev/null || true
          rm -rf "$DATA" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
