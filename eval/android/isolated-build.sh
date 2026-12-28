#!/bin/sh
# Runs a third-party build on macOS without access to your home folder, keychain or the SDK's device tools.
#   WORK=<experiment folder outside /Users> ANDROID_HOME=... JAVA_HOME=... eval/android/isolated-build.sh <folder in WORK> <command...>
# Optional: EXTRA_PATH for a private Flutter in WORK, PROBE_INSTALLED_NDK to build with an NDK that is already installed.
# The SDK is read-only, so a build that wants more SDK packages fails instead of installing them.
# The network stays open, and files outside /Users stay readable. A sandbox profile is not a virtual machine.
set -eu
: "${WORK:?}" "${ANDROID_HOME:?}" "${JAVA_HOME:?}"
[ $# -ge 2 ] || { echo 'Pass a folder in WORK and a command' >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)

refuse() { echo "$1" >&2; exit 2; }
# The sandbox compares real paths. `pwd -P` is not enough: it keeps /users as typed.
real_folder() { /bin/realpath "$1/." 2>/dev/null || refuse "Not a folder: $2"; }

WORK=$(real_folder "$WORK" WORK)
folder=$(real_folder "$1" 'the build folder')
sdk=$(real_folder "$ANDROID_HOME" ANDROID_HOME)
java=$(real_folder "$JAVA_HOME" JAVA_HOME)
node=$(real_folder "$(dirname "$(/bin/realpath "$(command -v node)")")/.." 'the folder of node')
shift

# /System/Volumes/Data/Users is another name for /Users.
case $WORK in / | /Users | /Users/* | /System | /System/*) refuse 'WORK has to be outside /Users' ;; esac
case $folder in "$WORK" | "$WORK"/*) ;; *) refuse 'The build folder has to be in WORK' ;; esac
# These become readable, so neither may be a home folder or hold one.
case $sdk in / | /Users | /System | /System/*) refuse 'ANDROID_HOME is not an SDK folder' ;; esac
case ${sdk#/Users/} in "$sdk" | */*) ;; *) refuse 'ANDROID_HOME is a home folder' ;; esac
[ -d "$sdk/build-tools" ] || refuse 'ANDROID_HOME is not an SDK folder'
if [ -n "${EXTRA_PATH:-}" ]; then
  EXTRA_PATH=$(real_folder "$EXTRA_PATH" EXTRA_PATH)
  case $EXTRA_PATH in "$WORK"/*) ;; *) refuse 'EXTRA_PATH has to be in WORK' ;; esac
fi
# A link in the SDK would hide the real path from the rule that blocks these.
platform_tools=$(/bin/realpath "$sdk/platform-tools" 2>/dev/null || echo "$sdk/platform-tools")
emulator=$(/bin/realpath "$sdk/emulator" 2>/dev/null || echo "$sdk/emulator")

isolated() {
  /usr/bin/sandbox-exec -D "WORK=$WORK" -D "SDK=$sdk" -D "NODE=$node" \
    -D "PLATFORM_TOOLS=$platform_tools" -D "EMULATOR=$emulator" -f "$here/isolated-build.sb" \
    /usr/bin/env -i "PATH=${EXTRA_PATH:+$EXTRA_PATH:}$java/bin:$node/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    "HOME=$WORK/home" "TMPDIR=$WORK/tmp" LANG=en_US.UTF-8 CI=1 \
    "JAVA_HOME=$java" "JAVA_TOOL_OPTIONS=-Duser.home=$WORK/home -Djava.io.tmpdir=$WORK/tmp" \
    "ANDROID_HOME=$sdk" "ANDROID_USER_HOME=$WORK/home/.android" "GRADLE_USER_HOME=$WORK/home/.gradle" \
    "npm_config_cache=$WORK/home/.npm" GIT_CONFIG_NOSYSTEM=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    EXPO_NO_TELEMETRY=1 DO_NOT_TRACK=1 FLUTTER_SUPPRESS_ANALYTICS=true \
    "PROBE_INSTALLED_NDK=${PROBE_INSTALLED_NDK:-}" "$@"
}

cd "$folder"
# Prepared inside the sandbox too: an earlier build may have left a link in WORK that leads out of it.
isolated /bin/sh -c 'mkdir -p "$HOME/.gradle/init.d" "$TMPDIR" && cat > "$HOME/.gradle/init.d/installed-ndk.init.gradle"' \
  < "$here/installed-ndk.init.gradle"
isolated "$@"
