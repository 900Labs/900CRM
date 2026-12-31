#!/usr/bin/env bash
# Run the core Rust tests inside the pinned Ubuntu 22.04 image. For the desktop
# executable and runtime checks see docs/RELEASE.md.
#
# From the repo root:
#   bash scripts/ci/linux-ubuntu-22.04-verify.sh
#
# This does not produce a .deb or prove a Debian 12 install.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required to verify the Ubuntu 22.04 link target." >&2
  exit 1
fi

arch="$(uname -m)"
case "$arch" in
  arm64|aarch64) docker_platform=linux/arm64 ;;
  *) docker_platform=linux/amd64 ;;
esac

docker run --rm \
  --platform "$docker_platform" \
  -v "${root}:/src" \
  -w /src \
  ubuntu:22.04@sha256:f8094bc50f643efc04935a4bc01e4050c7e117cfaefc6653c8215aa876f7762f \
  bash -lc '
    set -euo pipefail
    bash scripts/ci/linux-ubuntu-22.04-apt.sh
    bash scripts/ci/install-linux-rust.sh
    export PATH="$HOME/.cargo/bin:$PATH"
    cargo test --locked -p crm-core --offline 2>/dev/null || cargo test --locked -p crm-core
  '
