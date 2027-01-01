#!/usr/bin/env bash
# Start PictureCheck lokaal op http://localhost:4308 (gegevens in ./data).
set -euo pipefail
cd "$(dirname "$0")"
./build.sh
export PORT="${PORT:-4308}" DATA_DIR="${DATA_DIR:-$PWD/data}"
cd backend/publish
exec dotnet PictureCheck.Api.dll
