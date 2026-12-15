#!/usr/bin/env bash
# 扫描 publish/ 下所有 jar，生成 Minecraft 风格的 publish/manifest.json。
# 用法: BASE_URL=... bash workflow/manifest.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PUB="$ROOT/publish"
BASE_URL="${BASE_URL:-https://raw.githubusercontent.com/Qomicex-Public/Qomicex.Libraries/main/publish}"
GROUP="${GROUP:-org.lwjgl}"

os_for() {  # $1 = classifier（natives-linux-loongarch64 之类）
  case "$1" in
    *-windows*)  echo windows ;;
    *-osx*|*-macos*) echo osx ;;
    *-freebsd*)  echo freebsd ;;
    *-android*)  echo android ;;
    *-linux*)    echo linux ;;
    *)           echo "" ;;
  esac
}

arch_for() {  # $1 = classifier，只对本仓库自建的三个 os 细分架构
  case "$1" in
    natives-linux-*)    echo "${1#natives-linux-}" ;;
    natives-freebsd-*)  echo "${1#natives-freebsd-}" ;;
    natives-android-*)  echo "${1#natives-android-}" ;;
    *)                  echo "" ;;
  esac
}

# 逐个追写到临时文件再 slurp：条目多了以后（>2MB）不能再塞进 jq 的 argv（E2BIG）。
entries="$(mktemp)"
while IFS= read -r f; do
  rel="${f#"$PUB"/}"
  IFS='/' read -r _lib artifact version _file <<< "$rel"   # <lib>/<artifact>/<version>/<file>
  base="$artifact"
  classifier=""
  case "$artifact" in
    *-natives-*)
      base="${artifact%%-natives-*}"
      classifier="natives-${artifact##*-natives-}" ;;
  esac

  name="$GROUP:$base:$version"
  [ -z "$classifier" ] || name="$name:$classifier"
  os="$(os_for "$classifier")"
  arch="$(arch_for "$classifier")"
  jq -c -n \
    --arg name "$name" \
    --arg path "$rel" \
    --arg url "$BASE_URL/$rel" \
    --arg sha1 "$(sha1sum "$f" | cut -d' ' -f1)" \
    --argjson size "$(wc -c < "$f")" \
    --arg os "$os" \
    --arg arch "$arch" \
    '{name: $name,
      downloads: {artifact: {path: $path, url: $url, sha1: $sha1, size: $size}}}
      + (if $os == "" then {}
         else {rules: [{action: "allow", os: ({name: $os} + (if $arch == "" then {} else {arch: $arch} end))}]}
         end)' >> "$entries"
done < <(find "$PUB" -name '*.jar' -type f | sort)

jq -s '{libraries: .}' "$entries" > "$PUB/manifest.json"
rm -f "$entries"
echo "manifest: $(jq '.libraries | length' "$PUB/manifest.json") entries"
