#!/usr/bin/env bash
# Start PictureCheck lokaal op http://localhost:4308 (gegevens in ./data).
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-4308}" exec node --disable-warning=ExperimentalWarning server/index.js
