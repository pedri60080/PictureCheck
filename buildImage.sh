#!/usr/bin/env bash
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PIPELINE="$(cd "$REPO_ROOT/../../infra/DockerInfra/personal/build-pipeline" && pwd)"
exec "$PIPELINE/scripts/build-app.sh" picturecheck "$REPO_ROOT" picturecheck
