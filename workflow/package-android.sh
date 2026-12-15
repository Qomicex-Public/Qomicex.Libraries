#!/usr/bin/env bash
# 把 Pojav fork（src/lwjgl3-android）编出的 .so 打包成 publish/<libName>/<artifact>/<version>/ 下的 natives jar。
# 用法: bash workflow/package-android.sh <abi>   # abi = arm64 | arm32 | x86 | x64
set -euo pipefail

ABI="${1:?用法: package-android.sh <abi>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIB_NAME="${LIB_NAME:-lwjgl}"
SRC="$ROOT/src/lwjgl3-android"
OUT_ARCH="android-${ABI}"
VERSION="$(sed -n 's/^lwjglVersion=//p' "$SRC/gradle.properties" | head -1)"
REV="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"

[ -d "$SRC/bin" ] || { echo "::error::没找到 $SRC/bin，构建没跑完？"; exit 1; }

manifest_for() {  # $1 = lib
  {
    echo "Manifest-Version: 1.0"
    echo "Specification-Title: Lightweight Java Game Library - $(case "$1" in
      lwjgl) echo Core ;; lwjgl-glfw) echo GLFW ;; lwjgl-openal) echo OpenAL ;;
      lwjgl-opengl) echo OpenGL ;; lwjgl-stb) echo stb ;; *) echo "$1" ;; esac)"
    echo "Specification-Version: $VERSION"
    echo "Specification-Vendor: lwjgl.org"
    echo "Implementation-Title: $1"
    echo "Implementation-Version: build ${REV:0:7}"
    echo "Implementation-Vendor: lwjgl.org"
    echo "Multi-Release: true"
    echo "LWJGL-Platform: $OUT_ARCH"
    echo
  } > "$ROOT/jar-manifest.txt"
}

found=0
while IFS= read -r so; do
  name="$(basename "$so" .so)"; name="${name#lib}"
  case "$name" in
    lwjgl)                  lib=lwjgl ;;
    lwjgl_*)                lib="lwjgl-${name#lwjgl_}" ;;
    # 不含 glfw：LWJGL 的 libglfw.so 是 build.lwjgl.org 的 glibc 预编译版（ld-linux + libc.so.6），
    # Android 上 dlopen 不起来，lwjgl-glfw-natives-android-* 曾经因此是坏包（已删）。
    openal|freetype|shaderc) lib="lwjgl-${name}" ;;
    *) continue ;;   # 其它库（Pojav 私有依赖）按需再加
  esac

  libfile="$(basename "$so")"
  artifact="${lib}-natives-${OUT_ARCH}"
  out="$ROOT/publish/${LIB_NAME}/${artifact}/${VERSION}"
  mkdir -p "$out"
  manifest_for "$lib"
  ( cd "$(dirname "$so")" \
    && sha1sum "$libfile" | cut -d' ' -f1 > "$libfile.sha1" \
    && echo "$REV" > "$libfile.git" \
    && jar cfm "$out/${artifact}-${VERSION}.jar" "$ROOT/jar-manifest.txt" \
         "$libfile" "$libfile.sha1" "$libfile.git" )
  echo "published ${artifact}/${VERSION} <- ${libfile}"
  found=$((found + 1))
done < <(find "$SRC/bin/out" "$SRC/bin/libs/native/linux/$ABI" -name 'lib*.so' -type f 2>/dev/null | sort -u)

rm -f "$ROOT/jar-manifest.txt"
[ "$found" -gt 0 ] || { echo "::error::没找到任何 lib*.so（abi=$ABI）"; exit 1; }

# Java jar 与架构无关，只从 arm64 那次构建里收一份（fork 的 release 输出在 bin/RELEASE/<module>/<module>.jar）。
# 注意：这是 Pojav 打过补丁的 3.3.3（含 LWJGLX 兼容层），不是 Maven 上的原版。
if [ "$ABI" = "arm64" ] && [ -d "$SRC/bin/RELEASE" ]; then
  for jar in "$SRC"/bin/RELEASE/*/*.jar; do
    [ -e "$jar" ] || continue
    name="$(basename "$jar" .jar)"
    case "$name" in *-natives-*|*-sources*) continue ;; esac
    case " lwjgl lwjgl-glfw lwjgl-opengl lwjgl-opengles lwjgl-openal lwjgl-stb lwjgl-freetype lwjgl-jemalloc lwjgl-tinyfd lwjgl-lwjglx " in
      *" $name "*) ;;
      *) continue ;;
    esac
    out="$ROOT/publish/${LIB_NAME}/${name}/${VERSION}"
    mkdir -p "$out"
    cp "$jar" "$out/${name}-${VERSION}.jar"
    echo "published ${name}/${VERSION} <- $(basename "$jar") (java)"
  done
fi
