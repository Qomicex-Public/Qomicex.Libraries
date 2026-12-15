LOCAL_PATH := $(call my-dir)

include $(CLEAR_VARS)
LOCAL_MODULE := pojavexec
LOCAL_LDLIBS := -ldl -llog -landroid
LOCAL_C_INCLUDES := $(LOCAL_PATH)/jni
LOCAL_CFLAGS += -fvisibility=default
LOCAL_SRC_FILES := \
    jni/bigcoreaffinity.c \
    jni/egl_bridge.c \
    jni/ctxbridges/loader_dlopen.c \
    jni/ctxbridges/gl_bridge.c \
    jni/ctxbridges/osm_bridge.c \
    jni/ctxbridges/egl_loader.c \
    jni/ctxbridges/osmesa_loader.c \
    jni/ctxbridges/swap_interval_no_egl.c \
    jni/environ/environ.c \
    jni/jvm_hooks/emui_iterator_fix_hook.c \
    jni/jvm_hooks/java_exec_hooks.c \
    jni/jvm_hooks/lwjgl_dlopen_hook.c \
    jni/input_bridge_v3.c \
    jni/jre_launcher.c \
    jni/utils.c \
    jni/stdio_is.c \
    jni/driver_helper/nsbypass.c

ifeq ($(TARGET_ARCH_ABI),arm64-v8a)
LOCAL_CFLAGS += -DADRENO_POSSIBLE
endif
include $(BUILD_SHARED_LIBRARY)
