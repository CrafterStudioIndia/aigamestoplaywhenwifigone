#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

if command -v python3 >/dev/null 2>&1; then
  PORT=8080
  echo "Starting Cosmic Carnival on http://localhost:${PORT} (Press Ctrl+C to stop)..."
  (sleep 0.6 && xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true) &
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
else
  echo "Opening index.html in your default browser..."
  exec xdg-open "$DIR/index.html"
fi
