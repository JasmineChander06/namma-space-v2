#!/usr/bin/env bash
# Starts the Namma Space v2 web app locally so judges can open it in a browser.
# Usage:  bash run.sh            (default port 8000)
#         bash run.sh 9000       (custom port)
#         bash run.sh --build    (force rebuild viewer/ before serving)
# Serves site/ or viewer/dist/ with Python 3 (COOP/COEP enabled), or auto-builds viewer/ if needed.

set -euo pipefail
FORCE_BUILD=0
PORT="8000"
for arg in "$@"; do
  case "$arg" in
    --build|-b) FORCE_BUILD=1 ;;
    *) PORT="$arg" ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ "$FORCE_BUILD" -eq 0 ] && [ -f "$SCRIPT_DIR/site/index.html" ]; then
  DIR="$SCRIPT_DIR/site"
elif [ "$FORCE_BUILD" -eq 0 ] && [ -f "$SCRIPT_DIR/viewer/dist/index.html" ]; then
  DIR="$SCRIPT_DIR/viewer/dist"
elif [ -f "$SCRIPT_DIR/viewer/package.json" ]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "ERROR: Built site not found and npm is not installed to build viewer/." >&2
    exit 1
  fi
  echo "Building viewer in $SCRIPT_DIR/viewer..."
  (
    cd "$SCRIPT_DIR/viewer"
    if [ ! -d "node_modules" ]; then
      npm install
    fi
    npm run build
  )
  DIR="$SCRIPT_DIR/viewer/dist"
else
  echo "ERROR: index.html not found in $SCRIPT_DIR/site or $SCRIPT_DIR/viewer/dist." >&2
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
