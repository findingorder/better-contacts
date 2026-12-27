#!/usr/bin/env bash
# Browser mode: the Rust server on :3001 without the app window, and Vite on :5173 serving the client.
set -euo pipefail
cd "$(dirname "$0")/.."

for port in 3001 5173; do
  if ss -Htln "sport = :$port" | grep -q .; then
    echo "Port $port is already in use. Is Better Contacts already running in another terminal?" >&2
    exit 1
  fi
done

cargo build --quiet --manifest-path src-tauri/Cargo.toml --example web
src-tauri/target/debug/examples/web &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT

npm --prefix client run dev
