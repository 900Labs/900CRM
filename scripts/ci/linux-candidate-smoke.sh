#!/usr/bin/env bash
# Run one candidate format in a disposable, clean amd64 Ubuntu 22.04 or Debian 12 container.
set -euo pipefail

if [[ $# != 3 || ( "$1" != deb && "$1" != appimage ) || ! -d "$2" || ! "$3" =~ ^[1-9][0-9]*$ ]]; then
  echo "Usage: $0 {deb|appimage} ARTIFACT_DIRECTORY EXPECTED_SCHEMA_VERSION" >&2
  exit 2
fi

mode=$1
artifacts=$(realpath "$2")
expected_schema=$3
evidence_path=${SMOKE_SCREENSHOT:-}
if [[ -n $evidence_path && ( $evidence_path != /*.png || ! -d $(dirname "$evidence_path") ) ]]; then
  echo 'SMOKE_SCREENSHOT must be an absolute .png path in an existing evidence directory.' >&2
  exit 2
fi
if [[ $EUID != 0 ]]; then
  echo 'Run as root inside a disposable container so apt can install runtime packages.' >&2
  exit 2
fi

source /etc/os-release
case "$ID:$VERSION_ID" in
  ubuntu:22.04|debian:12) ;;
  *) echo "Unsupported runtime image: ${PRETTY_NAME:-$ID:$VERSION_ID}" >&2; exit 2 ;;
esac
if [[ $(dpkg --print-architecture) != amd64 ]]; then
  echo 'Use a linux/amd64 container for this x86-64 candidate check.' >&2
  exit 2
fi

pattern='*.deb'
[[ $mode != appimage ]] || pattern='*.AppImage'
mapfile -d '' -t candidates < <(find "$artifacts" -type f -name "$pattern" ! -name 'rw.*' -print0)
if [[ ${#candidates[@]} != 1 ]]; then
  echo "Expected exactly one $pattern under $artifacts, found ${#candidates[@]}." >&2
  exit 1
fi
asset=${candidates[0]}

export DEBIAN_FRONTEND=noninteractive
apt-get update

work=$(mktemp -d /tmp/900crm-candidate.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
# Let apt's download user read the candidate during installation.
chmod 755 "$work"

echo "Runtime image: ${PRETTY_NAME:-$ID:$VERSION_ID} ($(dpkg --print-architecture))"
printf 'Candidate: '
sha256sum "$asset"

if [[ $mode == deb ]]; then
  archive="$work/candidate.deb"
  install -m 644 "$asset" "$archive"
  package=$(dpkg-deb --field "$archive" Package)
  architecture=$(dpkg-deb --field "$archive" Architecture)
  depends=$(dpkg-deb --field "$archive" Depends)
  if [[ $architecture != amd64 || -z ${depends//[[:space:]]/} ]]; then
    echo "Expected an amd64 package with runtime dependencies, got $architecture: $depends" >&2
    exit 1
  fi
  printf 'Debian package: %s (%s)\nDepends: %s\n' "$package" "$architecture" "$depends"
  # Resolve dependencies and check linkage before the harness installs libraries.
  apt-get install -y --no-install-recommends "$archive"
  binary=/usr/bin/ninehundredcrm
  dpkg-query -L "$package" | grep -Fx "$binary"
  if [[ ! -x $binary ]]; then
    echo "Missing installed executable: $binary" >&2
    exit 1
  fi
  linker_status=0
  linked_libraries=$(LC_ALL=C ldd "$binary" 2>&1) || linker_status=$?
  if (( linker_status != 0 )) || grep -Fq 'not found' <<< "$linked_libraries"; then
    printf 'Debian executable failed its pre-harness linker check:\n%s\n' "$linked_libraries" >&2
    exit 1
  fi
  echo 'Debian executable resolves its shared libraries before the smoke tools are installed.'
  entry=$binary
  launch_mode='installed .deb under Xvfb'
else
  apt-get install -y --no-install-recommends libgtk-3-0 libwebkit2gtk-4.1-0
fi

for dependency in libgtk-3-0 libwebkit2gtk-4.1-0; do
  runtime_package=$(dpkg-query -W -f='${db:Status-Status} ${Version}' "$dependency")
  if [[ ${runtime_package%% *} != installed ]]; then
    echo "Expected runtime dependency $dependency to be installed: $runtime_package" >&2
    exit 1
  fi
  echo "Runtime package: $dependency ${runtime_package#installed }"
done

apt-get install -y --no-install-recommends \
  binutils ca-certificates dbus-x11 file fonts-dejavu-core imagemagick sqlite3 util-linux xauth xdotool xvfb
smoke_user=nobody
smoke_group=$(id -gn "$smoke_user")
install -d -m 700 -o "$smoke_user" -g "$smoke_group" \
  "$work/home" "$work/data" "$work/config" "$work/cache" "$work/state" "$work/runtime"
chown "$smoke_user:$smoke_group" "$work"

if [[ $mode == appimage ]]; then
  # AppImage extracts in the runtime image. This exercises the extracted payload,
  # not the FUSE mount path used for launching a normal AppImage.
  install -o "$smoke_user" -g "$smoke_group" -m 755 "$asset" "$work/candidate.AppImage"
  extractor=(./candidate.AppImage)
  if [[ ${SMOKE_APPIMAGE_QEMU:-0} == 1 ]]; then
    # Some ARM hosts emulate dynamic amd64 programs but cannot start the
    # AppImage's static runtime. Only use QEMU for its extraction command.
    command -v qemu-x86_64-static >/dev/null || {
      echo 'SMOKE_APPIMAGE_QEMU=1 requires qemu-x86_64-static in the runtime image.' >&2
      exit 1
    }
    extractor=(qemu-x86_64-static ./candidate.AppImage)
    echo 'Extracting AppImage with qemu-x86_64-static.'
  fi
  runuser -u "$smoke_user" -- env HOME="$work/home" bash -c '
    set -eu
    cd "$1"
    shift
    "$@" --appimage-extract > extract.log 2>&1 || { cat extract.log; exit 1; }
  ' bash "$work" "${extractor[@]}"
  binary="$work/squashfs-root/usr/bin/ninehundredcrm"
  entry="$work/squashfs-root/AppRun"
  launch_mode='extracted AppImage AppRun under Xvfb (no FUSE)'
fi
if [[ ! -x $binary || ! -x $entry ]]; then
  echo "Missing packaged executable or launch entry: $binary / $entry" >&2
  exit 1
fi
file "$binary"
readelf -h "$binary" | grep -E 'Machine:.*X86-64'

host_glibc=$(getconf GNU_LIBC_VERSION)
host_glibc=${host_glibc#glibc }
required_glibc=$(readelf --version-info "$binary" | awk '
  /Name: GLIBC_[0-9]/ { for (i = 1; i <= NF; i++) if ($i ~ /^GLIBC_[0-9]/) print substr($i, 7) }
' | sort -Vu | tail -n 1)
if [[ -z $required_glibc ]] || ! dpkg --compare-versions "$required_glibc" le 2.35 \
  || ! dpkg --compare-versions "$required_glibc" le "$host_glibc"; then
  echo "Unexpected executable glibc requirement ${required_glibc:-unknown} on host $host_glibc (Ubuntu ceiling: 2.35)." >&2
  exit 1
fi
echo "Executable glibc requirement: $required_glibc; runtime glibc: $host_glibc"
echo "Launch mode: $launch_mode"

runuser -u "$smoke_user" -- env -i \
  PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 GDK_BACKEND=x11 \
  HOME="$work/home" XDG_DATA_HOME="$work/data" XDG_CONFIG_HOME="$work/config" \
  XDG_CACHE_HOME="$work/cache" XDG_STATE_HOME="$work/state" XDG_RUNTIME_DIR="$work/runtime" \
  timeout --kill-after=5s 120s xvfb-run -a -s '-screen 0 1440x1000x24' dbus-run-session -- bash -s -- "$work" "$entry" "$expected_schema" <<'BASH'
set -euo pipefail
work=$1
entry=$2
expected_schema=$3
cd "$work"
"$entry" > app.log 2>&1 &
app_pid=$!
finish() {
  kill "$app_pid" 2>/dev/null || true
  for _ in {1..20}; do
    kill -0 "$app_pid" 2>/dev/null || break
    sleep 0.1
  done
  kill -KILL "$app_pid" 2>/dev/null || true
  wait "$app_pid" 2>/dev/null || true
  cat app.log
}
trap finish EXIT

db="$XDG_DATA_HOME/com.900labs.crm/900crm.db"
# The window may appear while migrations are still running. The expected
# version comes from crm-core in the same source checkout as the candidate.
schema=
for _ in {1..80}; do
  if ! kill -0 "$app_pid" 2>/dev/null; then
    echo 'The application exited before startup checks completed.' >&2
    exit 1
  fi
  if window=$(xdotool search --onlyvisible --limit 1 --name '^900CRM$' 2>/dev/null) && [[ -s $db ]] \
    && schema=$(sqlite3 -readonly "$db" 'PRAGMA user_version;' 2>/dev/null) && [[ $schema == "$expected_schema" ]]; then
    break
  fi
  sleep 1
done
if [[ -z ${window:-} || ! -s $db || $schema != "$expected_schema" ]]; then
  echo "Expected a visible 900CRM window and schema $expected_schema. Window: ${window:-missing}, schema: ${schema:-unavailable}." >&2
  find "$XDG_DATA_HOME" -maxdepth 3 -print >&2
  exit 1
fi

echo "Visible window: $(xdotool getwindowname "$window")"
integrity=$(sqlite3 -readonly "$db" 'PRAGMA integrity_check;')
if [[ $integrity != ok ]]; then
  echo "Database integrity check failed: $integrity" >&2
  exit 1
fi
foreign_keys=$(sqlite3 -readonly "$db" 'PRAGMA foreign_key_check;')
if [[ -n $foreign_keys ]]; then
  echo "Foreign key check failed on the new database." >&2
  exit 1
fi
rows=$(sqlite3 -readonly "$db" 'SELECT (SELECT count(*) FROM contacts)
  + (SELECT count(*) FROM deals) + (SELECT count(*) FROM activities)
  + (SELECT count(*) FROM deal_stage_history) + (SELECT count(*) FROM deal_quotes);')
if [[ $rows != 0 ]]; then
  echo "Expected an empty database, got CRM rows=$rows" >&2
  exit 1
fi
sleep 2
kill -0 "$app_pid"
colors=0
for _ in {1..20}; do
  if import -silent -window "$window" "$work/window.png" && [[ -s $work/window.png ]]; then
    colors=$(identify -format '%k' "$work/window.png")
    if [[ $colors =~ ^[0-9]+$ ]] && (( colors >= 16 )); then
      break
    fi
  fi
  sleep 1
done
if [[ ! $colors =~ ^[0-9]+$ ]] || (( colors < 16 )); then
  echo "Expected rendered window content, found $colors distinct colors." >&2
  exit 1
fi
kill -0 "$app_pid"
xdotool search --onlyvisible --limit 1 --name '^900CRM$' >/dev/null
echo "Rendered window image: $(identify -format '%wx%h' "$work/window.png"), $colors distinct colors"
echo "Database startup: integrity=$integrity schema=$schema CRM rows=$rows"
BASH

if [[ -n $evidence_path ]]; then
  install -m 644 "$work/window.png" "$evidence_path"
  echo "Screenshot: $evidence_path"
fi
echo "Candidate runtime smoke passed: $mode on ${PRETTY_NAME:-$ID:$VERSION_ID}."
