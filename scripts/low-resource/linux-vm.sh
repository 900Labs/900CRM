#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat >&2 <<'HELP'
Usage: linux-vm.sh GUEST_ASSETS CANDIDATE.deb NEW_OUTPUT_DIR [SYNTHETIC_010_WORKDAY.db]
GUEST_ASSETS must hold root.ext4, vmlinuz and initrd. Its initramfs must boot
virtio/ext4 and its /crmvm-init must be installed from linux-vm-init.sh.
Use QEMU to launch Debian 12 amd64 with no NIC, 4096 MiB RAM, two virtual CPUs,
and 12 MiB/s plus 100 IOPS per virtual disk. An empty workspace is seeded by default.
Set CRM_VM_TEST_RESTORE=1 to also attempt native restore cancellation.
Set QEMU_SYSTEM_X86_64 to the local emulator path. Set QEMU_BIOS_DIR if needed.
The offline ext4 media builder uses the existing Docker image debian:12-slim.
HELP
  exit 2
}

[[ $# == 3 || $# == 4 ]] || usage
test_restore=${CRM_VM_TEST_RESTORE:-0}
[[ $test_restore == 0 || $test_restore == 1 ]] || usage
assets=$(cd "$1" && pwd)
package=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
for input in "$assets/root.ext4" "$assets/vmlinuz" "$assets/initrd" "$package"; do
  test -s "$input"
done
root=$(cd "$(dirname "$0")" && pwd)
mkdir "$3"
output=$(cd "$3" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/900crm-linux-vm.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/media"
cp "$package" "$scratch/media/candidate.deb"
if [[ $# == 4 ]]; then
  cp "$4" "$scratch/media/sample.db"
fi
cp "$root/linux-vm-probe.py" "$scratch/media/probe.py"
if [[ $test_restore == 1 ]]; then
  touch "$scratch/media/test-restore"
fi
dd if=/dev/urandom of="$scratch/media/disk-probe" bs=1048576 count=32 2>/dev/null
cp -c "$assets/root.ext4" "$scratch/root.ext4" 2>/dev/null || cp --sparse=always "$assets/root.ext4" "$scratch/root.ext4" 2>/dev/null || cp "$assets/root.ext4" "$scratch/root.ext4"
chmod u+w "$scratch/root.ext4"
docker run --rm --pull=never --network none --cpus=1 --memory=256m \
  --mount "type=bind,src=$scratch,dst=/work" "${CRM_VM_EXT4_IMAGE:-debian:12-slim}" sh -ec '
    truncate -s 256M /work/media.ext4
    mkfs.ext4 -q -F -O ^orphan_file,^metadata_csum_seed -d /work/media /work/media.ext4
  '
qemu=${QEMU_SYSTEM_X86_64:-qemu-system-x86_64}
"$qemu" --version | tee "$output/qemu-version.txt"
disk_limit='bps=12582912,iops=100,bps_max=0,iops_max=0,cache=writeback'
args=( -accel tcg,thread=multi -machine pc -cpu max -smp 2 -m 4096
  -nodefaults -display none -serial stdio -monitor none -nic none -no-reboot
  -kernel "$assets/vmlinuz" -initrd "$assets/initrd"
  -append 'root=/dev/vda rw init=/crmvm-init 900crm.low_resource_guest=1 loglevel=3 panic=0 console=ttyS0,115200n8'
  -drive "file=$scratch/root.ext4,format=raw,if=virtio,$disk_limit"
  -drive "file=$scratch/media.ext4,format=raw,if=virtio,readonly=on,$disk_limit" )
if [[ -n ${QEMU_BIOS_DIR:-} ]]; then
  args=(-L "$QEMU_BIOS_DIR" "${args[@]}")
fi
printf '%q ' "$qemu" "${args[@]}" > "$output/command.txt"
printf '\n' >> "$output/command.txt"
status=0
python3 - "$qemu" "${args[@]}" > "$output/serial.log" 2>&1 <<'PY' || status=$?
import subprocess
import sys
try:
    sys.exit(subprocess.run(sys.argv[1:], timeout=720).returncode)
except subprocess.TimeoutExpired:
    sys.exit(124)
PY
verification=0
python3 "$root/linux_vm_report.py" "$output" "$test_restore" --require-attribution || verification=$?
printf 'QEMU exit=%s, evidence=%s\n' "$status" "$output"
test "$status" -eq 0 && test "$verification" -eq 0
