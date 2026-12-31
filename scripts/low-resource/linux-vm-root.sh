#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  printf '%s\n' 'Usage: linux-vm-root.sh LOCAL_DEBIAN_12_AMD64_IMAGE NEW_GUEST_ASSETS_DIR' >&2
  exit 2
fi

root=$(cd "$(dirname "$0")" && pwd)
mkdir "$2"
output=$(cd "$2" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/900crm-linux-prep.XXXXXXXX")
container=
cleanup() {
  if [[ -n $container ]]; then
    docker rm -f "$container" >/dev/null
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

# Only the disposable build container connects to Debian's package repositories.
container=$(docker run --pull=never --init --cpus=1 --memory=1g --platform linux/amd64 -d "$1" sleep infinity)
docker cp "$root/linux-vm-init.sh" "$container:/crmvm-init"
docker exec -e DEBIAN_FRONTEND=noninteractive "$container" bash -ec '
  printf "#!/bin/sh\nexit 101\n" > /usr/sbin/policy-rc.d
  chmod 755 /usr/sbin/policy-rc.d /crmvm-init
  mkdir -p /etc/initramfs-tools/conf.d
  printf "MODULES=list\n" > /etc/initramfs-tools/conf.d/900crm
  printf "%s\n" virtio_pci virtio_blk ext4 > /etc/initramfs-tools/modules
  apt-get update -qq
  apt-get -y -o Dpkg::Options::=--force-confold --no-install-recommends install linux-image-amd64 initramfs-tools xauth xvfb openbox xdotool scrot \
    python3 python3-pyatspi sqlite3 dbus dbus-x11 libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1 \
    fonts-dejavu-core xdg-utils
  test -s /vmlinuz && test -s /initrd.img
  lsinitramfs /initrd.img | grep -E "virtio_blk[.]ko|ext4[.]ko"
  useradd --create-home --shell /bin/bash crmvm
  apt-get clean
'
docker cp -L "$container:/vmlinuz" "$output/vmlinuz"
docker cp -L "$container:/initrd.img" "$output/initrd"
docker export -o "$scratch/root.tar" "$container"
docker run --rm --pull=never --network none --cpus=1 --memory=768m \
  --mount "type=bind,src=$scratch,dst=/work,readonly" \
  --mount "type=bind,src=$output,dst=/output" "${CRM_VM_EXT4_IMAGE:-debian:12-slim}" sh -ec '
    mkdir /rootfs
    tar -xpf /work/root.tar -C /rootfs --exclude="dev/*" --exclude="proc/*" --exclude="sys/*" \
      --exclude="tmp/*" --exclude="var/lib/apt/lists/*" --exclude="etc/machine-id" --exclude="var/lib/dbus/machine-id"
    rm -f /rootfs/.dockerenv
    mkdir -p /rootfs/dev /rootfs/proc /rootfs/sys /rootfs/run /rootfs/tmp
    chmod 1777 /rootfs/tmp
    truncate -s 2560M /output/root.ext4
    mkfs.ext4 -q -F -O ^orphan_file,^metadata_csum_seed -d /rootfs /output/root.ext4
  '
ls -lh "$output"/{vmlinuz,initrd,root.ext4}
