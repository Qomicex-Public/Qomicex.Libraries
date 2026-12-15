#!/usr/bin/env bash
# Build libpojavexec.so for one Android ABI.
# usage: workflow/build-pojavexec.sh <abi: arm64|arm32|x64|x86> <android_abi> <out_dir>
set -euo pipefail

ABI="${1:?usage: build-pojavexec.sh <arm64|arm32|x64|x86> <android_abi> <out_dir>}"
ANDROID_ABI="${2:?missing android_abi}"
OUT_DIR="${3:?missing out_dir}"

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  if [ -d /usr/local/lib/android/sdk/ndk ]; then
    ANDROID_NDK_HOME="$(ls -d /usr/local/lib/android/sdk/ndk/* 2>/dev/null | sort -V | tail -1)"
  elif [ -n "${ANDROID_NDK_ROOT:-}" ]; then
    ANDROID_NDK_HOME="${ANDROID_NDK_ROOT}"
  else
    echo "ANDROID_NDK_HOME is not set" >&2
    exit 1
  fi
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

"$ANDROID_NDK_HOME/ndk-build" \
  -C "$REPO_ROOT/src/pojavexec" \
  NDK_PROJECT_PATH="$REPO_ROOT/src/pojavexec" \
  APP_BUILD_SCRIPT="$REPO_ROOT/src/pojavexec/Android.mk" \
  NDK_APPLICATION_MK="$REPO_ROOT/src/pojavexec/Application.mk" \
  APP_ABI="$ANDROID_ABI" \
  APP_PLATFORM=android-21 \
  NDK_OUT="$OUT_DIR/obj" \
  NDK_LIBS_OUT="$OUT_DIR/libs" \
  -j"$(nproc)"

cp "$OUT_DIR/libs/$ANDROID_ABI/libpojavexec.so" "$OUT_DIR/libpojavexec.so"
echo "built $ABI ($ANDROID_ABI) -> $OUT_DIR/libpojavexec.so"
