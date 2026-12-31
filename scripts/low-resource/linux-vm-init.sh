#!/bin/bash
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
if [[ $$ != 1 ]]; then
  printf 'This script runs only as the test VM init.
' >&2
  exit 2
fi
mountpoint -q /proc || mount -t proc proc /proc
read -r boot_options < /proc/cmdline
case " $boot_options " in
  *' 900crm.low_resource_guest=1 '*) ;;
  *) printf 'Missing test VM boot marker.
' >&2; exit 2 ;;
esac
finish() {
  status=$?
  trap - EXIT
  printf 'CRM_VM_GUEST_EXIT=%s\n' "$status"
  sync
  printf o > /proc/sysrq-trigger || true
  sleep 10
  if [[ -x /sbin/poweroff ]]; then
    exec /sbin/poweroff --force --force
  fi
  printf "CRM_VM_POWEROFF_FAILED\n" >&2
  exit 1
}
trap finish EXIT

mountpoint -q /sys || mount -t sysfs sysfs /sys
mountpoint -q /dev || mount -t devtmpfs devtmpfs /dev
ln -sfn /proc/self/fd /dev/fd
ln -sfn /proc/self/fd/0 /dev/stdin
ln -sfn /proc/self/fd/1 /dev/stdout
ln -sfn /proc/self/fd/2 /dev/stderr
mkdir -p /dev/pts /dev/shm /run /media/fixture
mountpoint -q /dev/pts || mount -t devpts -o mode=0620,ptmxmode=0666 devpts /dev/pts
mountpoint -q /dev/shm || mount -t tmpfs -o mode=1777 tmpfs /dev/shm
mountpoint -q /run || mount -t tmpfs -o mode=0755 tmpfs /run
mount -o ro,nosuid,nodev /dev/vdb /media/fixture

printf 'Guest %s, kernel %s, cpus %s\n' "$(. /etc/os-release && printf '%s' "$PRETTY_NAME")" "$(uname -r)" "$(nproc)"
awk '/^(MemTotal|SwapTotal):/' /proc/meminfo
test "$(ls -1 /sys/class/net)" = lo
printf 'Guest interfaces: lo\n'
dpkg-query -W libgtk-3-0 libwebkit2gtk-4.1-0
sha256sum /media/fixture/candidate.deb
cp /media/fixture/disk-probe /var/tmp/crm-disk-probe
sync
python3 - <<'PYDISK'
import subprocess
import time

fixture = "/media/fixture/disk-probe"
workspace = "/var/tmp/crm-disk-probe"
for path, block in ((fixture, "128K"), (workspace, "128K"), (workspace, "4K")):
    print(f"Capped disk direct read {path}, 256 blocks of {block}", flush=True)
    started = time.monotonic()
    subprocess.run(["dd", f"if={path}", "of=/dev/null", "iflag=direct", f"bs={block}", "count=256"], check=True)
    if time.monotonic() - started < 2.0:
        raise SystemExit("The configured disk rate limit was not observed")
PYDISK
rm /var/tmp/crm-disk-probe
DEBIAN_FRONTEND=noninteractive dpkg -i /media/fixture/candidate.deb
command -v ninehundredcrm

user=crmvm
home=/home/$user
install -d -m 700 -o "$user" -g "$user" "$home" "$home/data" "$home/config" "$home/cache" "$home/state" "$home/runtime" "$home/data/com.900labs.crm"
dbus-uuidgen --ensure

desktop_session() {
  profile=$1
  shift
  runuser -u "$user" -- env -i PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 \
    GALLIUM_DRIVER=softpipe WEBKIT_DISABLE_COMPOSITING_MODE=1 GTK_MODULES=atk-bridge \
    HOME="$profile" XDG_DATA_HOME="$profile/data" XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache" \
    XDG_STATE_HOME="$profile/state" XDG_RUNTIME_DIR="$profile/runtime" \
    xvfb-run -a -s '-screen 0 1440x1000x24 -nolisten tcp' dbus-run-session -- /usr/bin/python3 /media/fixture/probe.py "$@"
}

db="$home/data/com.900labs.crm/900crm.db"
if [[ -f /media/fixture/sample.db ]]; then
  sha256sum /media/fixture/sample.db
  install -o "$user" -g "$user" -m 600 /media/fixture/sample.db "$db"
else
  profile="$home/bootstrap"
  install -d -m 700 -o "$user" -g "$user" "$profile" "$profile/data" "$profile/config" "$profile/cache" "$profile/state" "$profile/runtime"
  desktop_session "$profile" bootstrap
  sqlite3 -readonly "$profile/data/com.900labs.crm/900crm.db" ".backup $db"
  chown "$user:$user" "$db"
  chmod 600 "$db"
fi
runuser -u "$user" -- /usr/bin/python3 /media/fixture/probe.py seed "$db"
sync
printf 3 > /proc/sys/vm/drop_caches
if [[ -f /media/fixture/test-restore ]]; then
  desktop_session "$home" --restore
else
  desktop_session "$home"
fi
