#!/usr/bin/env bash
# Alle tests: eerst de spelregels en teksten, dan een heel spel en het inloggen tegen de gebouwde server.
set -euo pipefail
cd "$(dirname "$0")"
dotnet test backend/PictureCheck.slnx --nologo
./build.sh
node --disable-warning=ExperimentalWarning test/account.test.js
node test/game.test.js
