#!/usr/bin/env bash
# Starts the Namma Space v2 web app locally so judges can open it in a browser.
# Usage:  bash run.sh            (default port 8000)
#         bash run.sh 9000       (custom port)
# Needs only Python 3 (preinstalled on macOS/Linux). No npm install, no internet.

set -euo pipefail
PORT="${1:-8000}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ -f "$SCRIPT_DIR/site/index.html" ]; then
  DIR="$SCRIPT_DIR/site"
elif [ -f "$SCRIPT_DIR/viewer/dist/index.html" ]; then
  DIR="$SCRIPT_DIR/viewer/dist"
else
  echo "ERROR: index.html not found in $SCRIPT_DIR/site or $SCRIPT_DIR/viewer/dist." >&2
  echo "Put the built web app (viewer/dist/) inside site/ or run 'cd viewer && npm run build'." >&2
  exit 1
fi

PY=""
for cand in python3 python py; do
  if command -v "$cand" >/dev/null 2>&1; then
    if [ "$cand" = "py" ] && "$cand" -3 -c "import sys" >/dev/null 2>&1; then
      PY="py -3"; break
    elif "$cand" -c "import sys" >/dev/null 2>&1; then
      PY="$cand"; break
    fi
  fi
done
if [ -z "$PY" ]; then
  for p in /c/Users/*/AppData/Local/Programs/Python/Python*/python.exe /c/Python*/python.exe; do
    if [ -x "$p" ] && "$p" -c "import sys" >/dev/null 2>&1; then
      PY="$p"; break
    fi
  done
fi
if [ -z "$PY" ]; then
  echo "ERROR: Python 3 is required. Install it from https://www.python.org/downloads/" >&2
  exit 1
fi

URL="http://localhost:$PORT"
echo "Serving $DIR"
echo "Open $URL in Chrome or Edge. Press Ctrl+C to stop."

(
  sleep 1
  if command -v open >/dev/null 2>&1; then
    open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  elif command -v cmd.exe >/dev/null 2>&1; then
    cmd.exe /c start "" "$URL" >/dev/null 2>&1 || true
  fi
) &

cd "$DIR"
exec $PY -c '
import http.server, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".spz": "application/octet-stream",
        ".wasm": "application/wasm",
        ".js": "application/javascript",
        ".json": "application/json",
    }
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

port = int(sys.argv[1])
http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
' "$PORT"
