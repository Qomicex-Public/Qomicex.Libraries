#!/usr/bin/env python3
"""Check the FreeBSD LWJGL 3.3.3 artifacts before uploading them."""

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile


def verify(root: Path, arch: str) -> None:
    def jar(module: str) -> Path:
        return root / module / "3.3.3" / f"{module}-3.3.3.jar"

    for module in ("lwjgl", "lwjgl-glfw", "lwjgl-openal", "lwjgl-opengl",
                   "lwjgl-stb", "lwjgl-freetype", "lwjgl-jemalloc", "lwjgl-tinyfd"):
        for name in (module, f"{module}-natives-freebsd-{arch}"):
            with ZipFile(jar(name)) as package:
                if package.testzip() is not None:
                    raise ValueError(f"Corrupt JAR: {jar(name)}")

    for module, prefix in (("lwjgl", "system/Platform"), ("lwjgl-opengl", "opengl/GL"),
                           ("lwjgl-openal", "openal/ALC")):
        with ZipFile(jar(module)) as package:
            # javac places enum switch maps in synthetic inner classes.
            base = f"org/lwjgl/{prefix}"
            classes = [p for p in package.namelist() if p == base + ".class" or p.startswith(base + "$")]
            if not any(b"FREEBSD" in package.read(p) for p in classes):
                raise ValueError(f"{module} lacks FreeBSD dispatch")

    with ZipFile(jar(f"lwjgl-natives-freebsd-{arch}")) as package, tempfile.TemporaryDirectory() as tmp:
        machine = int.from_bytes(package.read("liblwjgl.so")[18:20], "little")
        if machine != {"x64": 62, "arm64": 183}[arch]:
            raise ValueError(f"Wrong ELF architecture for {arch}: {machine}")
        native = package.extract("liblwjgl.so", tmp)
        symbols = subprocess.check_output([shutil.which("llvm-nm") or "nm", "-D", "--defined-only", native], text=True)
        exports = {line.split()[-1].split("@")[0] for line in symbols.splitlines() if line.strip()}
        for symbol in ("Java_org_lwjgl_system_freebsd_DynamicLinkLoader_ndlopen",
                       "Java_org_lwjgl_system_JNI_invokePPV__JIIJJ"):
            if symbol not in exports:
                raise ValueError(f"{arch} liblwjgl.so lacks {symbol}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("arch", choices=["x64", "arm64"])
    args = parser.parse_args()
    verify(args.root, args.arch)
