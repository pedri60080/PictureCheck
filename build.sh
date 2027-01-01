#!/usr/bin/env bash
# Bouwt schermen en server samen in backend/publish, zoals in de Docker-image.
set -euo pipefail
cd "$(dirname "$0")"
(cd frontend/picturecheck-web && { [ -d node_modules ] || npm ci; } && npm run build)
rm -rf backend/publish
dotnet publish backend/src/PictureCheck.Api -c Release -o backend/publish --nologo
cp -r frontend/picturecheck-web/dist/picturecheck-web/browser backend/publish/wwwroot
