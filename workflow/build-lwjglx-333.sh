#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
out="${1:?expected LWJGL publish directory}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cp=""
for module in lwjgl lwjgl-{glfw,openal,opengl,stb,freetype,jemalloc,tinyfd}; do
  cp="${cp:+$cp:}$out/$module/3.3.3/$module-3.3.3.jar"
done
mkdir -p "$work/classes" "$out/lwjgl-lwjglx/3.3.3"
find src/lwjgl3-android/modules/lwjgl/lwjglx/src/main/java -name '*.java' > "$work/sources"
# JDK 9+ 的 ByteBuffer.limit 返回类型不同，仅指定 -target 8 会在 Java 8 上抛 NoSuchMethodError。
flags=()
if ! javac -version 2>&1 | grep -q '^javac 1\.8\.'; then
  flags+=(--release 8)
fi
javac -encoding UTF-8 "${flags[@]}" -cp "$cp" -d "$work/classes" @"$work/sources"
jarfile="$out/lwjgl-lwjglx/3.3.3/lwjgl-lwjglx-3.3.3.jar"
jar cf "$jarfile" -C "$work/classes" .
javac -encoding UTF-8 -cp "$jarfile:$cp" -d "$work" workflow/LwjglxClockTest.java
java -cp "$work:$jarfile:$cp" LwjglxClockTest
