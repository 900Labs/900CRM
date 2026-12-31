#!/usr/bin/env bash
# Build real release bundles inside Ubuntu 22.04. Mount source read-only,
# and supply a writable output directory on a separate mount.
set -euo pipefail

if [[ $# != 2 || ! -d "$1" || ! -d "$2" ]]; then
  echo "Usage: $0 SOURCE_DIRECTORY OUTPUT_DIRECTORY" >&2
  exit 2
fi
source_dir=$(realpath "$1")
output_dir=$(realpath "$2")
source /etc/os-release
if [[ $ID != ubuntu || $VERSION_ID != 22.04 || $(dpkg --print-architecture) != amd64 ]]; then
  echo 'Build the Linux x86-64 candidate in a clean Ubuntu 22.04 linux/amd64 container.' >&2
  exit 2
fi

bash "$source_dir/scripts/ci/linux-ubuntu-22.04-apt.sh"
bash "$source_dir/scripts/ci/install-linux-rust.sh"
export PATH="$HOME/.cargo/bin:$PATH"
node --version
rustc --version
getconf GNU_LIBC_VERSION

build_dir=$(mktemp -d /tmp/900crm-linux-build.XXXXXXXX)
trap 'rm -rf -- "$build_dir"' EXIT
tar -C "$source_dir" \
  --exclude='./.git' --exclude='./target' --exclude='./node_modules' --exclude='./dist' \
  --exclude='./apps/desktop/node_modules' --exclude='./apps/desktop/.svelte-kit' \
  --exclude='./apps/desktop/build' --exclude='./wiki' --exclude='./.codex' --exclude='./.agents' \
  --exclude='./release-assets' --exclude='./release-download' --exclude='./playwright-report' --exclude='./test-results' \
  -cf - . | tar -C "$build_dir" -xf -

cd "$build_dir"
npm ci
export APPIMAGE_EXTRACT_AND_RUN=1
# Only the presentation flag enters this container. Sign the finished files separately.
config=()
if [[ ${VITE_900CRM_SIGNED_UPDATES:-0} == 1 ]]; then
  config=(--config src-tauri/tauri.signed.conf.json)
fi
(cd apps/desktop && npx tauri build --bundles deb,appimage "${config[@]}" -- --locked)
# Leave the unpacked AppDir and intermediate assets inside the builder.
install -d "$output_dir/deb" "$output_dir/appimage"
install -m 644 target/release/bundle/deb/*.deb "$output_dir/deb/"
install -m 755 target/release/bundle/appimage/*.AppImage "$output_dir/appimage/"

if [[ -n ${OUTPUT_UID:-} && -n ${OUTPUT_GID:-} ]]; then
  chown -R -- "$OUTPUT_UID:$OUTPUT_GID" "$output_dir"
fi
