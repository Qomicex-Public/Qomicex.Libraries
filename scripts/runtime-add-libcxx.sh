#!/usr/bin/env bash
# 给 jre25 的 bin-<abi>.tar.xz 补上 libc++_shared.so。
# OpenJDK 25（FCL Build_JRE_25，NDK r28）的 .so 以共享 libc++ 构建，上游 bin 包漏打；
# 启动器在真机上没有系统 libc++_shared.so 会 dlopen libjli.so 失败。
# 用法: bash scripts/runtime-add-libcxx.sh <assetsDir> <java> [ndkRoot]
set -euo pipefail

assets_dir="$1"
java="$2"
ndk_root="${3:-${ANDROID_NDK_ROOT:-}}"

if [ "$java" != "25" ]; then
  echo "runtime-add-libcxx: java=$java 不需要 libc++_shared.so，跳过"
  exit 0
fi
if [ -z "$ndk_root" ]; then
  echo "::error::ANDROID_NDK_ROOT 未设置（需要 Android NDK r28）" >&2
  exit 1
fi

sysroot_libs="$ndk_root/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib"
declare -A triples=(
  [arm32]="arm-linux-androideabi"
  [arm64]="aarch64-linux-android"
  [x86]="i686-linux-android"
  [x64]="x86_64-linux-android"
)

shopt -s nullglob
files=("$assets_dir"/jre25-bin-*.tar.xz)
if [ ${#files[@]} -eq 0 ]; then
  echo "::error::$assets_dir 里没有 jre25-bin-*.tar.xz" >&2
  exit 1
fi

for archive in "${files[@]}"; do
  base="$(basename "$archive")"
  abi="${base#jre25-bin-}"
  abi="${abi%.tar.xz}"
  triple="${triples[$abi]:-}"
  if [ -z "$triple" ]; then
    echo "::error::未知 ABI: $base" >&2
    exit 1
  fi
  src="$sysroot_libs/$triple/libc++_shared.so"
  if [ ! -f "$src" ]; then
    echo "::error::NDK 里找不到 $src" >&2
    exit 1
  fi

  work="$(mktemp -d)"
  tar -xJf "$archive" -C "$work"
  if [ -f "$work/lib/libc++_shared.so" ]; then
    echo "  = $base 已有 lib/libc++_shared.so，跳过"
    rm -rf "$work"
    continue
  fi
  install -m 0644 "$src" "$work/lib/libc++_shared.so"
  abs_archive="$(cd "$(dirname "$archive")" && pwd)/$base"
  out="$abs_archive.tmp"
  (cd "$work" && XZ_OPT="-6 --threads=0" tar -cJf "$out" .)
  mv "$out" "$abs_archive"
  rm -rf "$work"
  echo "  + $base 注入 $triple/libc++_shared.so"
done
