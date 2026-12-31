#!/usr/bin/env bash
# Bootstrap the pinned Rust compiler in the Linux build containers.
set -euo pipefail

rustup_version=1.29.4
toolchain=1.100.1
# Checksums published under static.rust-lang.org/rustup/archive/1.29.4/.
case "$(uname -s):$(uname -m)" in
  Linux:x86_64)
    target=x86_64-unknown-linux-gnu
    rustup_sha256=dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13
    ;;
  Linux:aarch64)
    target=aarch64-unknown-linux-gnu
    rustup_sha256=62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125
    ;;
  *)
    echo 'The Rust bootstrap requires a Linux x86-64 or ARM64 container.' >&2
    exit 2
    ;;
esac
installer_dir=$(mktemp -d)
trap 'rm -rf -- "$installer_dir"' EXIT
installer="$installer_dir/rustup-init"

curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error --location \
  --connect-timeout 15 --max-time 120 --retry 3 --output "$installer" \
  "https://static.rust-lang.org/rustup/archive/$rustup_version/$target/rustup-init"
printf '%s  %s\n' "$rustup_sha256" "$installer" | sha256sum --check --strict
chmod 700 "$installer"
"$installer" -y --profile minimal --default-toolchain "$toolchain" --no-modify-path
