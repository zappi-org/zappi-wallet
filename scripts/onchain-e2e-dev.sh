#!/usr/bin/env bash
# Local onchain e2e rig: bitcoind regtest + cdk-mintd with the real BDK onchain backend.
#
#   ./scripts/onchain-e2e-dev.sh up        # start bitcoind (docker, host network) and the mint on 127.0.0.1:8086
#   ./scripts/onchain-e2e-dev.sh btc ...   # bitcoin-cli against the rig (e.g. btc getblockcount)
#   ./scripts/onchain-e2e-dev.sh fund      # mine 101 blocks so the miner wallet has spendable coins
#   ./scripts/onchain-e2e-dev.sh status | logs | down | reset
#
# Test use only: throwaway mnemonics and RPC password, regtest, no real funds. Overrides: ONCHAIN_MINT_PORT.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${FAKEMINT_IMAGE:-cashubtc/mintd:0.18.3}"
BTC_IMAGE="${ONCHAIN_BTC_IMAGE:-ruimarinho/bitcoin-core:28}"
PORT="${ONCHAIN_MINT_PORT:-8086}"
RPC_PORT=18543
RPC_PASS=zappi-e2e-regtest
MINT=zappi-onchain-mint
BTC=zappi-onchain-bitcoind
DATA="$APP_DIR/.onchain-e2e.local"           # gitignored (*.local)
MNEMONIC="abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
BDK_MNEMONIC="legal winner thank year wave sausage worth useful legal winner thank yellow"
MINTD=(docker run --rm --network host -v "$DATA:/data" -e "CDK_MINTD_MNEMONIC=$MNEMONIC" -e "CDK_MINTD_BDK_MNEMONIC=$BDK_MNEMONIC" -e "CDK_MINTD_BDK_BITCOIND_RPC_PASSWORD=$RPC_PASS" --entrypoint cdk-mintd "$IMAGE" -w /data)
cli() { docker exec "$BTC" bitcoin-cli -regtest -rpcport="$RPC_PORT" -rpcuser=zappi -rpcpassword="$RPC_PASS" "$@"; }

case "${1:-}" in
  up)
    docker rm -f "$MINT" "$BTC" >/dev/null 2>&1 || true
    mkdir -p "$DATA"; chmod a+rwx "$DATA"
    docker run -d --name "$BTC" --network host "$BTC_IMAGE" bitcoind -regtest -printtoconsole \
      -rpcport="$RPC_PORT" -rpcuser=zappi -rpcpassword="$RPC_PASS" -rpcbind=127.0.0.1 -rpcallowip=127.0.0.1 \
      -fallbackfee=0.0002 -txindex=1 -port=18544 -listen=0 >/dev/null
    for _ in $(seq 1 60); do cli getblockcount >/dev/null 2>&1 && break; sleep 0.5; done
    cli getblockcount >/dev/null 2>&1 || { docker logs "$BTC" 2>&1 | tail -n 20; echo "bitcoind did not come up" >&2; exit 1; }
    cli -named createwallet wallet_name=miner >/dev/null 2>&1 || cli loadwallet miner >/dev/null 2>&1 || true
    [ "$(cli getblockcount)" -ge 101 ] || cli generatetoaddress 101 "$(cli -rpcwallet=miner getnewaddress)" >/dev/null
    cp "$APP_DIR/scripts/onchain-mint/config.toml" "$DATA/config.toml"
    sed -i "s/8086/$PORT/g" "$DATA/config.toml"
    "${MINTD[@]}" config init --new-mint --file /data/config.toml >/dev/null 2>&1 || true
    docker run -d --name "$MINT" --network host -v "$DATA:/data" \
      -e "CDK_MINTD_MNEMONIC=$MNEMONIC" -e "CDK_MINTD_BDK_MNEMONIC=$BDK_MNEMONIC" -e "CDK_MINTD_BDK_BITCOIND_RPC_PASSWORD=$RPC_PASS" \
      --entrypoint cdk-mintd "$IMAGE" -w /data --enable-logging >/dev/null
    for _ in $(seq 1 90); do
      curl -fs -m 2 "http://localhost:$PORT/v1/info" >/dev/null 2>&1 && { echo "onchain rig up: mint http://localhost:$PORT, bitcoind rpc 127.0.0.1:$RPC_PORT"; exit 0; }
      sleep 0.5
    done
    docker logs "$MINT" 2>&1 | tail -n 30; echo "mint did not come up" >&2; exit 1 ;;
  btc)    shift; cli "$@" ;;
  fund)   cli generatetoaddress 101 "$(cli -rpcwallet=miner getnewaddress)" >/dev/null; cli getblockcount ;;
  status) curl -fs -m 3 "http://localhost:$PORT/v1/info" ;;
  logs)   docker logs -f "$MINT" ;;
  down)   docker rm -f "$MINT" "$BTC" >/dev/null 2>&1 || true ;;
  reset)  docker rm -f "$MINT" "$BTC" >/dev/null 2>&1 || true
          [ -d "$DATA" ] && docker run --rm -v "$DATA:/data" --entrypoint sh "$IMAGE" -c 'rm -rf /data/* /data/.[!.]*' 2>/dev/null || true
          rm -rf "$DATA" ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
