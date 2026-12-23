#!/usr/bin/env bash
# JRE 8 的 bin 包把 .so 放在 lib/<arch>/{jli,server|client}，各 ABI 路径不同；
# 在保留原布局（JRE 8 的 libjli 内部按 OS_ARCH 找 lib/<arch>/...）的基础上，
# 额外生成与 JRE 17/21/25 一致的扁平兼容路径：
#   lib/libjli.so、lib/server/libjvm.so、lib/*.so、lib/jvm.cfg
# 用法: bash scripts/runtime-normalize-jre8.sh <assetsDir> <java>
set -euo pipefail

assets_dir="$1"
java="$2"

if [ "$java" != "8" ]; then
  echo "runtime-normalize-jre8: java=$java 不需要扁平化兼容路径，跳过"
  exit 0
fi

shopt -s nullglob
files=("$assets_dir"/jre8-bin-*.tar.xz)
if [ ${#files[@]} -eq 0 ]; then
  echo "::error::$assets_dir 里没有 jre8-bin-*.tar.xz" >&2
  exit 1
fi

for archive in "${files[@]}"; do
  base="$(basename "$archive")"
  work="$(mktemp -d)"
  tar -xJf "$archive" -C "$work"

  jlis=("$work"/lib/*/jli/libjli.so)
  if [ ${#jlis[@]} -ne 1 ]; then
    echo "::error::$base 里 lib/*/jli/libjli.so 数量异常: ${#jlis[@]}" >&2
    rm -rf "$work"
    exit 1
  fi
  jli="${jlis[0]}"
  archdir="$(dirname "$(dirname "$jli")")"

  cp -pf "$jli" "$work/lib/libjli.so"
  if [ -f "$archdir/server/libjvm.so" ]; then
    vmdir="$archdir/server"
  elif [ -f "$archdir/client/libjvm.so" ]; then
    vmdir="$archdir/client"
  else
    echo "::error::$base 里找不到 server/client 的 libjvm.so" >&2
    rm -rf "$work"
    exit 1
  fi
  mkdir -p "$work/lib/server"
  cp -pf "$vmdir/libjvm.so" "$work/lib/server/libjvm.so"
  for f in "$archdir"/*.so "$archdir"/jvm.cfg "$archdir"/*.properties; do
    cp -pf "$f" "$work/lib/$(basename "$f")"
  done
  test -f "$work/lib/libjli.so"
  test -f "$work/lib/server/libjvm.so"

  abs_archive="$(cd "$(dirname "$archive")" && pwd)/$base"
  out="$abs_archive.tmp"
  (cd "$work" && XZ_OPT="-6 --threads=0" tar -cJf "$out" .)
  mv "$out" "$abs_archive"
  rm -rf "$work"
  echo "  + $base 生成扁平 lib/libjli.so / lib/server/libjvm.so 等副本（原 lib/<arch> 保留）"
done
