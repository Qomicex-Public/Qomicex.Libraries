/*
 * Copyright LWJGL. All rights reserved.
 * License terms: https://www.lwjgl.org/license
 */
package core.freebsd.templates

import org.lwjgl.generator.*

val dlfcn = "DynamicLinkLoader".nativeClass(Module.CORE_FREEBSD, nativeSubPath = "freebsd") {
    nativeImport("<dlfcn.h>")

    documentation = "Native bindings to &lt;dlfcn.h&gt;."

    val Modes = IntConstant(
        "The {@code mode} argument to #dlopen() contains one of the following.",

        "RTLD_LAZY"..0x00001,
        "RTLD_NOW"..0x00002,
        "RTLD_MODEMASK"..0x3,
        "RTLD_GLOBAL"..0x00100,
        "RTLD_LOCAL".."0",
        "RTLD_TRACE"..0x00200,
        "RTLD_NODELETE"..0x01000,
        "RTLD_NOLOAD"..0x02000,
        "RTLD_DEEPBIND"..0x04000
    ).javaDocLinks

    opaque_p(
        "dlopen",
        """
        Loads the dynamic library file named by the null-terminated string {@code filename} and returns an opaque "handle" for the dynamic library.
        """,

        nullable..charUTF8.const.p("filename", "the name of the dynamic library to open, or #NULL"),
        int("mode", "a bitfield", Modes, LinkMode.BITFIELD)
    )

    charUTF8.p(
        "dlerror",
        "Returns a human readable string describing the most recent error that occurred from #dlopen(), #dlsym() or #dlclose().",
        void()
    )

    opaque_p(
        "dlsym",
        "Takes a \"handle\" of a dynamic library returned by #dlopen() and the null-terminated symbol name, returning the address where that symbol is loaded.",

        opaque_p("handle", "the dynamic library handle"),
        charASCII.const.p("name", "the symbol name")
    )

    int(
        "dlclose",
        "Decrements the reference count on the dynamic library handle.",

        opaque_p("handle", "the dynamic library to close")
    )

}
