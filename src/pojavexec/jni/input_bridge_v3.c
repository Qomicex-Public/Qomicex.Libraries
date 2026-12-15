/*
 * V3 input bridge implementation, adapted for com.qomicex.platform.ExecBridge.
 *
 * Vendored from PojavLauncherTeam/PojavLauncher v3_openjdk
 * app_pojavlauncher/src/main/jni/input_bridge_v3.c (LGPL-3.0); see ../NOTICE.
 */

#include <assert.h>
#include <dlfcn.h>
#include <jni.h>
#include <libgen.h>
#include <stdlib.h>
#include <string.h>
#include <stdatomic.h>
#include <math.h>

#define TAG __FILE_NAME__
#include "log.h"
#include "utils.h"
#include "environ/environ.h"
#include "jvm_hooks/jvm_hooks.h"

#define EVENT_TYPE_CHAR 1000
#define EVENT_TYPE_CHAR_MODS 1001
#define EVENT_TYPE_CURSOR_ENTER 1002
#define EVENT_TYPE_KEY 1005
#define EVENT_TYPE_MOUSE_BUTTON 1006
#define EVENT_TYPE_SCROLL 1007

#define TRY_ATTACH_ENV(env_name, vm, error_message, then) JNIEnv* env_name;\
do {                                                                       \
    env_name = get_attached_env(vm);                                       \
    if(env_name == NULL) {                                                 \
        printf(error_message);                                             \
        then                                                               \
    }                                                                      \
} while(0)

extern JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_setupBridgeWindow(JNIEnv *env, jclass clazz, jobject surface);
extern JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_releaseBridgeWindow(JNIEnv *env, jclass clazz);

static void registerFunctions(JNIEnv *env);

typedef struct {
    JNIEnv *env;
    bool attached;
} DalvikEnv;

static bool dalvik_env_acquire(JNIEnv *current, JavaVM *dvm, DalvikEnv *out) {
    out->env = NULL;
    out->attached = false;
    if (dvm == NULL) return false;
    if (current != NULL) {
        JavaVM *currentVm = NULL;
        if ((*current)->GetJavaVM(current, &currentVm) == JNI_OK && currentVm == dvm) {
            out->env = current;
            return true;
        }
    }
    JNIEnv *env = NULL;
    jint result = (*dvm)->GetEnv(dvm, (void **) &env, JNI_VERSION_1_4);
    if (result == JNI_EDETACHED) {
        result = (*dvm)->AttachCurrentThread(dvm, &env, NULL);
        if (result == JNI_OK) out->attached = true;
    }
    if (result != JNI_OK || env == NULL) return false;
    out->env = env;
    return true;
}

static void dalvik_env_release(JavaVM *dvm, DalvikEnv *dalvikEnv) {
    if (dvm != NULL && dalvikEnv->attached) {
        (*dvm)->DetachCurrentThread(dvm);
    }
    dalvikEnv->env = NULL;
    dalvikEnv->attached = false;
}

static jmethodID optional_static_method(JNIEnv *env, jclass cls, const char *name, const char *signature) {
    if (cls == NULL) return NULL;
    jmethodID method = (*env)->GetStaticMethodID(env, cls, name, signature);
    if (method == NULL) {
        (*env)->ExceptionClear(env);
    }
    return method;
}

jint JNI_OnLoad(JavaVM* vm, __attribute__((unused)) void* reserved) {
    if (pojav_environ->dalvikJavaVMPtr == NULL) {
        LOGI("Saving DVM environ...");
        //Save dalvik global JavaVM pointer
        pojav_environ->dalvikJavaVMPtr = vm;
        JNIEnv *dvEnv = NULL;
        if ((*vm)->GetEnv(vm, (void**) &dvEnv, JNI_VERSION_1_4) == JNI_OK && dvEnv != NULL) {
            jclass bridgeClass = (*dvEnv)->FindClass(dvEnv, "com/qomicex/platform/ExecBridge");
            if (bridgeClass == NULL) {
                (*dvEnv)->ExceptionClear(dvEnv);
                LOGE("ExecBridge class not found");
            } else {
                pojav_environ->bridgeClazz = (*dvEnv)->NewGlobalRef(dvEnv, bridgeClass);
                (*dvEnv)->DeleteLocalRef(dvEnv, bridgeClass);
            }
            pojav_environ->method_accessAndroidClipboard =
                    optional_static_method(dvEnv, pojav_environ->bridgeClazz,
                                           "accessAndroidClipboard", "(ILjava/lang/String;)Ljava/lang/String;");
            pojav_environ->method_onGrabStateChanged =
                    optional_static_method(dvEnv, pojav_environ->bridgeClazz,
                                           "onGrabStateChanged", "(Z)V");
            pojav_environ->method_onDirectInputEnable =
                    optional_static_method(dvEnv, pojav_environ->bridgeClazz,
                                           "onDirectInputEnable", "()V");
        }
        // ExecBridge send* callbacks must be queued for the render thread.
        pojav_environ->isUseStackQueueCall = JNI_TRUE;
    } else if (pojav_environ->dalvikJavaVMPtr != vm) {
        LOGI("Saving JVM environ...");
        pojav_environ->runtimeJavaVMPtr = vm;
        JNIEnv *vmEnv = NULL;
        if ((*vm)->GetEnv(vm, (void**) &vmEnv, JNI_VERSION_1_4) == JNI_OK && vmEnv != NULL) {
            jclass glfwClass = (*vmEnv)->FindClass(vmEnv, "org/lwjgl/glfw/GLFW");
            if (glfwClass == NULL) {
                (*vmEnv)->ExceptionClear(vmEnv);
                LOGE("GLFW class not found");
            } else {
                pojav_environ->vmGlfwClass = (*vmEnv)->NewGlobalRef(vmEnv, glfwClass);
                (*vmEnv)->DeleteLocalRef(vmEnv, glfwClass);
                pojav_environ->method_glftSetWindowAttrib = optional_static_method(
                        vmEnv, pojav_environ->vmGlfwClass, "glfwSetWindowAttrib", "(JII)V");
                pojav_environ->method_internalWindowSizeChanged = optional_static_method(
                        vmEnv, pojav_environ->vmGlfwClass, "internalWindowSizeChanged", "(J)V");
                pojav_environ->method_internalChangeMonitorSize = optional_static_method(
                        vmEnv, pojav_environ->vmGlfwClass, "internalChangeMonitorSize", "(II)V");
                jfieldID field_keyDownBuffer = (*vmEnv)->GetStaticFieldID(
                        vmEnv, pojav_environ->vmGlfwClass, "keyDownBuffer", "Ljava/nio/ByteBuffer;");
                if (field_keyDownBuffer != NULL) {
                    jobject keyDownBufferJ = (*vmEnv)->GetStaticObjectField(
                            vmEnv, pojav_environ->vmGlfwClass, field_keyDownBuffer);
                    if (keyDownBufferJ != NULL) {
                        pojav_environ->keyDownBuffer = (*vmEnv)->GetDirectBufferAddress(vmEnv, keyDownBufferJ);
                        (*vmEnv)->DeleteLocalRef(vmEnv, keyDownBufferJ);
                    }
                } else {
                    (*vmEnv)->ExceptionClear(vmEnv);
                }
                jfieldID field_mouseDownBuffer = (*vmEnv)->GetStaticFieldID(
                        vmEnv, pojav_environ->vmGlfwClass, "mouseDownBuffer", "Ljava/nio/ByteBuffer;");
                if (field_mouseDownBuffer != NULL) {
                    jobject mouseDownBufferJ = (*vmEnv)->GetStaticObjectField(
                            vmEnv, pojav_environ->vmGlfwClass, field_mouseDownBuffer);
                    if (mouseDownBufferJ != NULL) {
                        pojav_environ->mouseDownBuffer = (*vmEnv)->GetDirectBufferAddress(vmEnv, mouseDownBufferJ);
                        (*vmEnv)->DeleteLocalRef(vmEnv, mouseDownBufferJ);
                    }
                } else {
                    (*vmEnv)->ExceptionClear(vmEnv);
                }
            }
            hookExec(vmEnv);
            installLwjglDlopenHook(vmEnv);
            installEMUIIteratorMititgation(vmEnv);
        }
    }

    if(pojav_environ->dalvikJavaVMPtr == vm) {
        //perform in all DVM instances, not only during first ever set up
        JNIEnv *env = NULL;
        if ((*vm)->GetEnv(vm, (void**) &env, JNI_VERSION_1_4) == JNI_OK) {
            registerFunctions(env);
        }
    }
    pojav_environ->isGrabbing = JNI_FALSE;
    return JNI_VERSION_1_4;
}

#define ADD_CALLBACK_WWIN(NAME) \
JNIEXPORT jlong JNICALL Java_org_lwjgl_glfw_GLFW_nglfwSet##NAME##Callback(JNIEnv * env, jclass cls, jlong window, jlong callbackptr) { \
    void** oldCallback = (void**) &pojav_environ->GLFW_invoke_##NAME; \
    pojav_environ->GLFW_invoke_##NAME = (GLFW_invoke_##NAME##_func*) (uintptr_t) callbackptr; \
    return (jlong) (uintptr_t) *oldCallback; \
}

ADD_CALLBACK_WWIN(Char)
ADD_CALLBACK_WWIN(CharMods)
ADD_CALLBACK_WWIN(CursorEnter)
ADD_CALLBACK_WWIN(CursorPos)
ADD_CALLBACK_WWIN(Key)
ADD_CALLBACK_WWIN(MouseButton)
ADD_CALLBACK_WWIN(Scroll)

#undef ADD_CALLBACK_WWIN

void updateMonitorSize(int width, int height) {
    if (pojav_environ->glfwThreadVmEnv == NULL || pojav_environ->vmGlfwClass == NULL ||
        pojav_environ->method_internalChangeMonitorSize == NULL) return;
    (*pojav_environ->glfwThreadVmEnv)->CallStaticVoidMethod(pojav_environ->glfwThreadVmEnv, pojav_environ->vmGlfwClass, pojav_environ->method_internalChangeMonitorSize, width, height);
}
void updateWindowSize(void* window) {
    if (pojav_environ->glfwThreadVmEnv == NULL || pojav_environ->vmGlfwClass == NULL ||
        pojav_environ->method_internalWindowSizeChanged == NULL) return;
    (*pojav_environ->glfwThreadVmEnv)->CallStaticVoidMethod(pojav_environ->glfwThreadVmEnv, pojav_environ->vmGlfwClass, pojav_environ->method_internalWindowSizeChanged, (jlong)window);
}

void pojavPumpEvents(void* window) {
    if(pojav_environ->shouldUpdateMouse) {
        pojav_environ->GLFW_invoke_CursorPos(window, floor(pojav_environ->cursorX),
                                             floor(pojav_environ->cursorY));
    }
    if(pojav_environ->shouldUpdateMonitorSize) {
        updateWindowSize(window);
    }

    size_t index = pojav_environ->outEventIndex;
    size_t targetIndex = pojav_environ->outTargetIndex;

    while (targetIndex != index) {
        GLFWInputEvent event = pojav_environ->events[index];
        switch (event.type) {
            case EVENT_TYPE_CHAR:
                if(pojav_environ->GLFW_invoke_Char) pojav_environ->GLFW_invoke_Char(window, event.i1);
                break;
            case EVENT_TYPE_CHAR_MODS:
                if(pojav_environ->GLFW_invoke_CharMods) pojav_environ->GLFW_invoke_CharMods(window, event.i1, event.i2);
                break;
            case EVENT_TYPE_CURSOR_ENTER:
                if(pojav_environ->GLFW_invoke_CursorEnter) pojav_environ->GLFW_invoke_CursorEnter(window, event.i1);
                break;
            case EVENT_TYPE_KEY:
                if(pojav_environ->GLFW_invoke_Key) pojav_environ->GLFW_invoke_Key(window, event.i1, event.i2, event.i3, event.i4);
                break;
            case EVENT_TYPE_MOUSE_BUTTON:
                if(pojav_environ->GLFW_invoke_MouseButton) pojav_environ->GLFW_invoke_MouseButton(window, event.i1, event.i2, event.i3);
                break;
            case EVENT_TYPE_SCROLL:
                if(pojav_environ->GLFW_invoke_Scroll) pojav_environ->GLFW_invoke_Scroll(window, event.d1, event.d2);
                break;
        }

        index++;
        if (index >= EVENT_WINDOW_SIZE)
            index -= EVENT_WINDOW_SIZE;
    }

    // The out target index is updated by the rewinder
}

/** Prepare the library for sending out callbacks to all windows */
void pojavStartPumping() {
    size_t counter = atomic_load_explicit(&pojav_environ->eventCounter, memory_order_acquire);
    size_t index = pojav_environ->outEventIndex;

    unsigned targetIndex = index + counter;
    if (targetIndex >= EVENT_WINDOW_SIZE)
        targetIndex -= EVENT_WINDOW_SIZE;

    // Only accessed by one unique thread, no need to atomic store
    pojav_environ->inEventCount = counter;
    pojav_environ->outTargetIndex = targetIndex;

    //PumpEvents is called for every window, so this logic should be there in order to correctly distribute events to all windows.
    if((pojav_environ->cLastX != pojav_environ->cursorX || pojav_environ->cLastY != pojav_environ->cursorY) && pojav_environ->GLFW_invoke_CursorPos) {
        pojav_environ->cLastX = pojav_environ->cursorX;
        pojav_environ->cLastY = pojav_environ->cursorY;
        pojav_environ->shouldUpdateMouse = true;
    }
    if(pojav_environ->shouldUpdateMonitorSize) {
        // Perform a monitor size update here to avoid doing it on every single window
        updateMonitorSize(pojav_environ->savedWidth, pojav_environ->savedHeight);
        // Mark the monitor size as consumed (since GLFW was made aware of it)
        pojav_environ->monitorSizeConsumed = true;
    }
}

/** Prepare the library for the next round of new events */
void pojavStopPumping() {
    pojav_environ->outEventIndex = pojav_environ->outTargetIndex;

    // New events may have arrived while pumping, so remove only the difference before the start and end of execution
    atomic_fetch_sub_explicit(&pojav_environ->eventCounter, pojav_environ->inEventCount, memory_order_acquire);
    // Make sure the next frame won't send mouse or monitor updates if it's unnecessary
    pojav_environ->shouldUpdateMouse = false;
    // Only reset the update flag if the monitor size was consumed by pojavStartPumping. This
    // will delay the update to next frame if it had occured between pojavStartPumping and pojavStopPumping,
    // but it's better than not having it apply at all
    if(pojav_environ->shouldUpdateMonitorSize && pojav_environ->monitorSizeConsumed) {
        pojav_environ->shouldUpdateMonitorSize = false;
        pojav_environ->monitorSizeConsumed = false;
    }

}

JNIEXPORT void JNICALL
Java_org_lwjgl_glfw_GLFW_nglfwGetCursorPos(JNIEnv *env, __attribute__((unused)) jclass clazz, __attribute__((unused)) jlong window, jobject xpos,
                                          jobject ypos) {
    *(double*)(*env)->GetDirectBufferAddress(env, xpos) = pojav_environ->cursorX;
    *(double*)(*env)->GetDirectBufferAddress(env, ypos) = pojav_environ->cursorY;
}

JNIEXPORT void JNICALL JavaCritical_org_lwjgl_glfw_GLFW_nglfwGetCursorPosA(__attribute__((unused)) jlong window, jint lengthx, jdouble* xpos, jint lengthy, jdouble* ypos) {
    *xpos = pojav_environ->cursorX;
    *ypos = pojav_environ->cursorY;
}

JNIEXPORT void JNICALL
Java_org_lwjgl_glfw_GLFW_nglfwGetCursorPosA(JNIEnv *env, __attribute__((unused)) jclass clazz, __attribute__((unused)) jlong window,
                                            jdoubleArray xpos, jdoubleArray ypos) {
    (*env)->SetDoubleArrayRegion(env, xpos, 0,1, &pojav_environ->cursorX);
    (*env)->SetDoubleArrayRegion(env, ypos, 0,1, &pojav_environ->cursorY);
}

JNIEXPORT void JNICALL JavaCritical_org_lwjgl_glfw_GLFW_glfwSetCursorPos(__attribute__((unused)) jlong window, jdouble xpos,
                                                                         jdouble ypos) {
    pojav_environ->cLastX = pojav_environ->cursorX = xpos;
    pojav_environ->cLastY = pojav_environ->cursorY = ypos;
}

JNIEXPORT void JNICALL
Java_org_lwjgl_glfw_GLFW_glfwSetCursorPos(__attribute__((unused)) JNIEnv *env, __attribute__((unused)) jclass clazz, __attribute__((unused)) jlong window, jdouble xpos,
                                          jdouble ypos) {
    JavaCritical_org_lwjgl_glfw_GLFW_glfwSetCursorPos(window, xpos, ypos);
}

void sendData(int type, int i1, int i2, int i3, int i4) {
    size_t pending = atomic_load_explicit(&pojav_environ->eventCounter, memory_order_acquire);
    if (pending >= EVENT_WINDOW_SIZE) {
        atomic_fetch_add_explicit(&pojav_environ->droppedEvents, 1, memory_order_relaxed);
        return;
    }
    GLFWInputEvent *event = &pojav_environ->events[pojav_environ->inEventIndex];
    event->type = type;
    event->i1 = i1;
    event->i2 = i2;
    event->i3 = i3;
    event->i4 = i4;
    event->d1 = 0.0;
    event->d2 = 0.0;

    if (++pojav_environ->inEventIndex >= EVENT_WINDOW_SIZE)
        pojav_environ->inEventIndex -= EVENT_WINDOW_SIZE;

    atomic_fetch_add_explicit(&pojav_environ->eventCounter, 1, memory_order_acquire);
}

static void sendDataScroll(double xoffset, double yoffset) {
    size_t pending = atomic_load_explicit(&pojav_environ->eventCounter, memory_order_acquire);
    if (pending >= EVENT_WINDOW_SIZE) {
        atomic_fetch_add_explicit(&pojav_environ->droppedEvents, 1, memory_order_relaxed);
        return;
    }
    GLFWInputEvent *event = &pojav_environ->events[pojav_environ->inEventIndex];
    event->type = EVENT_TYPE_SCROLL;
    event->i1 = 0;
    event->i2 = 0;
    event->i3 = 0;
    event->i4 = 0;
    event->d1 = xoffset;
    event->d2 = yoffset;

    if (++pojav_environ->inEventIndex >= EVENT_WINDOW_SIZE)
        pojav_environ->inEventIndex -= EVENT_WINDOW_SIZE;

    atomic_fetch_add_explicit(&pojav_environ->eventCounter, 1, memory_order_acquire);
}

/*
 * Clipboard helper shared by ExecBridge.getClipboard/setClipboard and the
 * JVM-side CallbackBridge.nativeClipboard. Prefers an optional Java helper on
 * ExecBridge, then falls back to reflection (ActivityThread -> ClipboardManager).
 */
static jstring clipboard_fallback(JNIEnv *denv, jint action, jstring text) {
    jstring result = NULL;
    if (action != CLIPBOARD_COPY && action != CLIPBOARD_PASTE) return NULL;
    if ((*denv)->PushLocalFrame(denv, 32) != JNI_OK) return NULL;

    jclass activityThreadClass = (*denv)->FindClass(denv, "android/app/ActivityThread");
    if (activityThreadClass == NULL) goto done;
    jmethodID currentApplication = (*denv)->GetStaticMethodID(
            denv, activityThreadClass, "currentApplication", "()Landroid/app/Application;");
    if (currentApplication == NULL) goto done;
    jobject app = (*denv)->CallStaticObjectMethod(denv, activityThreadClass, currentApplication);
    if ((*denv)->ExceptionCheck(denv) || app == NULL) {
        (*denv)->ExceptionClear(denv);
        goto done;
    }

    jclass contextClass = (*denv)->FindClass(denv, "android/content/Context");
    if (contextClass == NULL) goto done;
    jmethodID getSystemService = (*denv)->GetMethodID(
            denv, contextClass, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;");
    if (getSystemService == NULL) goto done;
    jstring serviceName = (*denv)->NewStringUTF(denv, "clipboard");
    jobject clipboard = (*denv)->CallObjectMethod(denv, app, getSystemService, serviceName);
    if ((*denv)->ExceptionCheck(denv) || clipboard == NULL) {
        (*denv)->ExceptionClear(denv);
        goto done;
    }

    jclass clipboardClass = (*denv)->FindClass(denv, "android/content/ClipboardManager");
    if (clipboardClass == NULL) goto done;
    jclass clipDataClass = (*denv)->FindClass(denv, "android/content/ClipData");
    if (clipDataClass == NULL) goto done;

    if (action == CLIPBOARD_PASTE) {
        jmethodID getPrimaryClip = (*denv)->GetMethodID(
                denv, clipboardClass, "getPrimaryClip", "()Landroid/content/ClipData;");
        if (getPrimaryClip == NULL) goto done;
        jobject clip = (*denv)->CallObjectMethod(denv, clipboard, getPrimaryClip);
        if ((*denv)->ExceptionCheck(denv) || clip == NULL) {
            (*denv)->ExceptionClear(denv);
            goto done;
        }
        jmethodID getItemCount = (*denv)->GetMethodID(denv, clipDataClass, "getItemCount", "()I");
        if (getItemCount == NULL) goto done;
        jint itemCount = (*denv)->CallIntMethod(denv, clip, getItemCount);
        if ((*denv)->ExceptionCheck(denv) || itemCount <= 0) {
            (*denv)->ExceptionClear(denv);
            goto done;
        }
        jmethodID getItemAt = (*denv)->GetMethodID(
                denv, clipDataClass, "getItemAt", "(I)Landroid/content/ClipData$Item;");
        if (getItemAt == NULL) goto done;
        jobject item = (*denv)->CallObjectMethod(denv, clip, getItemAt, 0);
        if ((*denv)->ExceptionCheck(denv) || item == NULL) {
            (*denv)->ExceptionClear(denv);
            goto done;
        }
        jclass itemClass = (*denv)->FindClass(denv, "android/content/ClipData$Item");
        if (itemClass == NULL) goto done;
        jmethodID getText = (*denv)->GetMethodID(denv, itemClass, "getText", "()Ljava/lang/CharSequence;");
        if (getText == NULL) goto done;
        jobject charSequence = (*denv)->CallObjectMethod(denv, item, getText);
        if ((*denv)->ExceptionCheck(denv) || charSequence == NULL) {
            (*denv)->ExceptionClear(denv);
            goto done;
        }
        jclass objectClass = (*denv)->GetObjectClass(denv, charSequence);
        jmethodID toString = (*denv)->GetMethodID(denv, objectClass, "toString", "()Ljava/lang/String;");
        if (toString == NULL) goto done;
        result = (jstring) (*denv)->CallObjectMethod(denv, charSequence, toString);
        if ((*denv)->ExceptionCheck(denv)) {
            (*denv)->ExceptionClear(denv);
            result = NULL;
        }
    } else {
        jmethodID newPlainText = (*denv)->GetStaticMethodID(
                denv, clipDataClass, "newPlainText",
                "(Ljava/lang/CharSequence;Ljava/lang/CharSequence;)Landroid/content/ClipData;");
        if (newPlainText == NULL) goto done;
        jstring label = (*denv)->NewStringUTF(denv, "qomicex");
        jstring safeText = text;
        if (safeText == NULL) safeText = (*denv)->NewStringUTF(denv, "");
        if (safeText == NULL) goto done;
        jobject clip = (*denv)->CallStaticObjectMethod(denv, clipDataClass, newPlainText, label, safeText);
        if ((*denv)->ExceptionCheck(denv) || clip == NULL) {
            (*denv)->ExceptionClear(denv);
            goto done;
        }
        jmethodID setPrimaryClip = (*denv)->GetMethodID(
                denv, clipboardClass, "setPrimaryClip", "(Landroid/content/ClipData;)V");
        if (setPrimaryClip == NULL) goto done;
        (*denv)->CallVoidMethod(denv, clipboard, setPrimaryClip, clip);
        if ((*denv)->ExceptionCheck(denv)) {
            (*denv)->ExceptionClear(denv);
        }
    }

done:
    if ((*denv)->ExceptionCheck(denv)) {
        (*denv)->ExceptionClear(denv);
        result = NULL;
    }
    return (jstring) (*denv)->PopLocalFrame(denv, result);
}

static jstring execbridge_clipboard(JNIEnv *denv, jint action, jstring text) {
    if (denv == NULL) return NULL;
    if (pojav_environ->bridgeClazz != NULL && pojav_environ->method_accessAndroidClipboard != NULL) {
        jstring result = (jstring) (*denv)->CallStaticObjectMethod(
                denv, pojav_environ->bridgeClazz, pojav_environ->method_accessAndroidClipboard, action, text);
        if (!(*denv)->ExceptionCheck(denv)) return result;
        (*denv)->ExceptionClear(denv);
    }
    return clipboard_fallback(denv, action, text);
}

void critical_set_stackqueue(jboolean use_input_stack_queue) {
    pojav_environ->isUseStackQueueCall = (int) use_input_stack_queue;
}

JNIEXPORT jstring JNICALL Java_org_lwjgl_glfw_CallbackBridge_nativeClipboard(JNIEnv* env, __attribute__((unused)) jclass clazz, jint action, jbyteArray copySrc) {
    JavaVM *dvm = pojav_environ->dalvikJavaVMPtr;
    if (dvm == NULL) return NULL;
    DalvikEnv dalvikEnv;
    if (!dalvik_env_acquire(env, dvm, &dalvikEnv)) return NULL;
    JNIEnv *denv = dalvikEnv.env;

    jstring copyDst = NULL;
    if (copySrc != NULL) {
        jsize len = (*env)->GetArrayLength(env, copySrc);
        jbyte *bytes = (*env)->GetByteArrayElements(env, copySrc, NULL);
        if (bytes != NULL) {
            char *copySrcC = (char *) malloc((size_t) len + 1);
            if (copySrcC != NULL) {
                memcpy(copySrcC, bytes, (size_t) len);
                copySrcC[len] = '\0';
                copyDst = (*denv)->NewStringUTF(denv, copySrcC);
                free(copySrcC);
            }
            (*env)->ReleaseByteArrayElements(env, copySrc, bytes, JNI_ABORT);
        }
    }

    jstring paste = execbridge_clipboard(denv, action, copyDst);
    jstring pasteDst = NULL;
    if (paste != NULL) {
        pasteDst = convertStringJVM(denv, env, paste);
    }
    if (copyDst != NULL) (*denv)->DeleteLocalRef(denv, copyDst);
    if (paste != NULL) (*denv)->DeleteLocalRef(denv, paste);
    dalvik_env_release(dvm, &dalvikEnv);
    return pasteDst;
}

JNIEXPORT jboolean JNICALL JavaCritical_org_lwjgl_glfw_CallbackBridge_nativeSetInputReady(jboolean inputReady) {
    LOGI("Input ready: %i", inputReady);
    pojav_environ->isInputReady = inputReady;
    return pojav_environ->isUseStackQueueCall;
}

JNIEXPORT jboolean JNICALL Java_org_lwjgl_glfw_CallbackBridge_nativeSetInputReady(__attribute__((unused)) JNIEnv* env, __attribute__((unused)) jclass clazz, jboolean inputReady) {
    return JavaCritical_org_lwjgl_glfw_CallbackBridge_nativeSetInputReady(inputReady);
}

static void update_grabbing_state(JNIEnv *env, jboolean grabbing) {
    pojav_environ->isGrabbing = grabbing;
    JavaVM *dvm = pojav_environ->dalvikJavaVMPtr;
    if (dvm == NULL || pojav_environ->bridgeClazz == NULL ||
        pojav_environ->method_onGrabStateChanged == NULL) return;
    DalvikEnv dalvikEnv;
    if (!dalvik_env_acquire(env, dvm, &dalvikEnv)) return;
    (*dalvikEnv.env)->CallStaticVoidMethod(
            dalvikEnv.env, pojav_environ->bridgeClazz, pojav_environ->method_onGrabStateChanged, grabbing);
    if ((*dalvikEnv.env)->ExceptionCheck(dalvikEnv.env)) {
        (*dalvikEnv.env)->ExceptionClear(dalvikEnv.env);
    }
    dalvik_env_release(dvm, &dalvikEnv);
}

JNIEXPORT void JNICALL Java_org_lwjgl_glfw_CallbackBridge_nativeSetGrabbing(JNIEnv* env, __attribute__((unused)) jclass clazz, jboolean grabbing) {
    update_grabbing_state(env, grabbing);
}

JNIEXPORT void JNICALL Java_com_qomicex_platform_ExecBridge_setGrabbing(JNIEnv* env, __attribute__((unused)) jclass clazz, jboolean grabbing) {
    update_grabbing_state(env, grabbing);
}

JNIEXPORT jboolean JNICALL
Java_org_lwjgl_glfw_CallbackBridge_nativeEnableGamepadDirectInput(JNIEnv *env, __attribute__((unused)) jclass clazz) {
    JavaVM *dvm = pojav_environ->dalvikJavaVMPtr;
    if (dvm == NULL || pojav_environ->bridgeClazz == NULL ||
        pojav_environ->method_onDirectInputEnable == NULL) return JNI_TRUE;
    DalvikEnv dalvikEnv;
    if (!dalvik_env_acquire(env, dvm, &dalvikEnv)) return JNI_FALSE;
    (*dalvikEnv.env)->CallStaticVoidMethod(
            dalvikEnv.env, pojav_environ->bridgeClazz, pojav_environ->method_onDirectInputEnable);
    if ((*dalvikEnv.env)->ExceptionCheck(dalvikEnv.env)) {
        (*dalvikEnv.env)->ExceptionClear(dalvikEnv.env);
    }
    dalvik_env_release(dvm, &dalvikEnv);
    return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_org_lwjgl_glfw_CallbackBridge_nativeSendData(__attribute__((unused)) JNIEnv *env, __attribute__((unused)) jclass clazz,
                                                  __attribute__((unused)) jboolean isAndroid, __attribute__((unused)) jint type,
                                                  __attribute__((unused)) jstring data) {
    // The GLFW stub declares this native; it is a no-op on this bridge.
}

static void critical_send_char(jchar codepoint) {
    if (pojav_environ->GLFW_invoke_Char && pojav_environ->isInputReady) {
        if (pojav_environ->isUseStackQueueCall) {
            sendData(EVENT_TYPE_CHAR, codepoint, 0, 0, 0);
        } else {
            pojav_environ->GLFW_invoke_Char((void*) pojav_environ->showingWindow, (unsigned int) codepoint);
        }
    }
}

static void critical_send_cursor_enter(jboolean entered) {
    if (pojav_environ->GLFW_invoke_CursorEnter && pojav_environ->isInputReady) {
        jint value = entered ? 1 : 0;
        pojav_environ->isCursorEntered = value != 0;
        if (pojav_environ->isUseStackQueueCall) {
            sendData(EVENT_TYPE_CURSOR_ENTER, value, 0, 0, 0);
        } else {
            pojav_environ->GLFW_invoke_CursorEnter((void*) pojav_environ->showingWindow, value);
        }
    }
}

static void critical_send_cursor_pos(jfloat x, jfloat y) {
#ifdef DEBUG
    LOGD("Sending cursor position \n");
#endif
    if (pojav_environ->GLFW_invoke_CursorPos && pojav_environ->isInputReady) {
        if (!pojav_environ->isCursorEntered) {
            if (pojav_environ->GLFW_invoke_CursorEnter) {
                pojav_environ->isCursorEntered = true;
                if (pojav_environ->isUseStackQueueCall) {
                    sendData(EVENT_TYPE_CURSOR_ENTER, 1, 0, 0, 0);
                } else {
                    pojav_environ->GLFW_invoke_CursorEnter((void*) pojav_environ->showingWindow, 1);
                }
            } else if (pojav_environ->isGrabbing) {
                // Some Minecraft versions does not use GLFWCursorEnterCallback
                // This is a smart check, as Minecraft will not in grab mode if already not.
                pojav_environ->isCursorEntered = true;
            }
        }

        if (!pojav_environ->isUseStackQueueCall) {
            pojav_environ->GLFW_invoke_CursorPos((void*) pojav_environ->showingWindow, (double) (x), (double) (y));
        } else {
            pojav_environ->cursorX = x;
            pojav_environ->cursorY = y;
        }
    }
}

static void critical_send_key(jint key, jint scancode, jint action, jint mods) {
    if (pojav_environ->GLFW_invoke_Key && pojav_environ->isInputReady) {
        if (pojav_environ->keyDownBuffer != NULL) {
            int index = key - 31;
            if (index < 0) index = 0;
            if (index < 317) pojav_environ->keyDownBuffer[index] = (jbyte) action;
        }
        if (pojav_environ->isUseStackQueueCall) {
            sendData(EVENT_TYPE_KEY, key, scancode, action, mods);
        } else {
            pojav_environ->GLFW_invoke_Key((void*) pojav_environ->showingWindow, key, scancode, action, mods);
        }
    }
}

static void critical_send_mouse_button(jint button, jint action, jint mods) {
    if (pojav_environ->GLFW_invoke_MouseButton && pojav_environ->isInputReady) {
        if (pojav_environ->mouseDownBuffer != NULL && button >= 0 && button < 8) {
            pojav_environ->mouseDownBuffer[button] = (jbyte) action;
        }
        if (pojav_environ->isUseStackQueueCall) {
            sendData(EVENT_TYPE_MOUSE_BUTTON, button, action, mods, 0);
        } else {
            pojav_environ->GLFW_invoke_MouseButton((void*) pojav_environ->showingWindow, button, action, mods);
        }
    }
}

static void critical_send_screen_size(jint width, jint height) {
    pojav_environ->savedWidth = width;
    pojav_environ->savedHeight = height;
    pojav_environ->monitorSizeConsumed = false;
    pojav_environ->shouldUpdateMonitorSize = true;
}

static void critical_send_scroll(jdouble xoffset, jdouble yoffset) {
    if (pojav_environ->GLFW_invoke_Scroll && pojav_environ->isInputReady) {
        if (pojav_environ->isUseStackQueueCall) {
            sendDataScroll(xoffset, yoffset);
        } else {
            pojav_environ->GLFW_invoke_Scroll((void*) pojav_environ->showingWindow, xoffset, yoffset);
        }
    }
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendKey(JNIEnv *env, jclass clazz, jint key, jint scancode, jint action, jint mods) {
    critical_send_key(key, scancode, action, mods);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendChar(JNIEnv *env, jclass clazz, jchar codepoint) {
    critical_send_char(codepoint);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendCursorPos(JNIEnv *env, jclass clazz, jfloat x, jfloat y) {
    critical_send_cursor_pos(x, y);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendCursorEnter(JNIEnv *env, jclass clazz, jboolean entered) {
    critical_send_cursor_enter(entered);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendMouseButton(JNIEnv *env, jclass clazz, jint button, jint action, jint mods) {
    critical_send_mouse_button(button, action, mods);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendScroll(JNIEnv *env, jclass clazz, jdouble dx, jdouble dy) {
    critical_send_scroll(dx, dy);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_sendScreenSize(JNIEnv *env, jclass clazz, jint width, jint height) {
    critical_send_screen_size(width, height);
}

JNIEXPORT void JNICALL Java_org_lwjgl_glfw_GLFW_nglfwSetShowingWindow(__attribute__((unused)) JNIEnv* env, __attribute__((unused)) jclass clazz, jlong window) {
    pojav_environ->showingWindow = (jlong) window;
}

JNIEXPORT void JNICALL Java_com_qomicex_platform_ExecBridge_setWindowAttrib(JNIEnv *env, __attribute__((unused)) jclass clazz, jint attrib, jint value) {
    if (!pojav_environ->showingWindow) return;
    JavaVM *jvm = pojav_environ->runtimeJavaVMPtr;
    if (jvm == NULL || pojav_environ->vmGlfwClass == NULL ||
        pojav_environ->method_glftSetWindowAttrib == NULL) return;

    JNIEnv *jvm_env = get_attached_env(jvm);
    if (jvm_env == NULL) return;
    (*jvm_env)->CallStaticVoidMethod(
            jvm_env, pojav_environ->vmGlfwClass,
            pojav_environ->method_glftSetWindowAttrib,
            (jlong) pojav_environ->showingWindow, attrib, value);
    if ((*jvm_env)->ExceptionCheck(jvm_env)) {
        (*jvm_env)->ExceptionClear(jvm_env);
    }
}

static jfloat get_android_density(JNIEnv *env) {
    jfloat density = 1.0f;
    if (env == NULL) return density;
    if ((*env)->PushLocalFrame(env, 8) != JNI_OK) return density;

    jclass resourcesClass = (*env)->FindClass(env, "android/content/res/Resources");
    if (resourcesClass == NULL) goto done;
    jmethodID getSystem = (*env)->GetStaticMethodID(
            env, resourcesClass, "getSystem", "()Landroid/content/res/Resources;");
    if (getSystem == NULL) goto done;
    jobject resources = (*env)->CallStaticObjectMethod(env, resourcesClass, getSystem);
    if ((*env)->ExceptionCheck(env) || resources == NULL) {
        (*env)->ExceptionClear(env);
        goto done;
    }
    jmethodID getDisplayMetrics = (*env)->GetMethodID(
            env, resourcesClass, "getDisplayMetrics", "()Landroid/util/DisplayMetrics;");
    if (getDisplayMetrics == NULL) goto done;
    jobject metrics = (*env)->CallObjectMethod(env, resources, getDisplayMetrics);
    if ((*env)->ExceptionCheck(env) || metrics == NULL) {
        (*env)->ExceptionClear(env);
        goto done;
    }
    jclass metricsClass = (*env)->GetObjectClass(env, metrics);
    jfieldID densityField = (*env)->GetFieldID(env, metricsClass, "density", "F");
    if (densityField == NULL) goto done;
    density = (*env)->GetFloatField(env, metrics, densityField);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        density = 1.0f;
    }

done:
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        density = 1.0f;
    }
    (*env)->PopLocalFrame(env, NULL);
    return density;
}

JNIEXPORT jfloat JNICALL
Java_com_qomicex_platform_ExecBridge_getContentScale(JNIEnv *env, __attribute__((unused)) jclass clazz) {
    return get_android_density(env);
}

JNIEXPORT jstring JNICALL
Java_com_qomicex_platform_ExecBridge_getClipboard(JNIEnv *env, __attribute__((unused)) jclass clazz) {
    return execbridge_clipboard(env, CLIPBOARD_PASTE, NULL);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_setClipboard(JNIEnv *env, __attribute__((unused)) jclass clazz, jstring text) {
    jstring result = execbridge_clipboard(env, CLIPBOARD_COPY, text);
    if (result != NULL) (*env)->DeleteLocalRef(env, result);
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_setGamepadButton(__attribute__((unused)) JNIEnv *env,
                                                      __attribute__((unused)) jclass clazz,
                                                      jint button, jboolean pressed) {
    if (button >= 0 && button < 15) {
        pojav_environ->gamepadState.buttons[button] = pressed ? 1 : 0;
    }
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_setGamepadAxis(__attribute__((unused)) JNIEnv *env,
                                                    __attribute__((unused)) jclass clazz,
                                                    jint axis, jfloat value) {
    if (axis >= 0 && axis < 6) {
        pojav_environ->gamepadState.axes[axis] = value;
    }
}

JNIEXPORT void JNICALL
Java_com_qomicex_platform_ExecBridge_resetGamepad(__attribute__((unused)) JNIEnv *env,
                                                  __attribute__((unused)) jclass clazz) {
    memset(&pojav_environ->gamepadState, 0, sizeof(pojav_environ->gamepadState));
}

const static JNINativeMethod exec_bridge_fcns[] = {
        {"setupBridgeWindow", "(Landroid/view/Surface;)V", (void *) Java_com_qomicex_platform_ExecBridge_setupBridgeWindow},
        {"releaseBridgeWindow", "()V", (void *) Java_com_qomicex_platform_ExecBridge_releaseBridgeWindow},
        {"sendKey", "(IIII)V", (void *) Java_com_qomicex_platform_ExecBridge_sendKey},
        {"sendChar", "(C)V", (void *) Java_com_qomicex_platform_ExecBridge_sendChar},
        {"sendCursorPos", "(FF)V", (void *) Java_com_qomicex_platform_ExecBridge_sendCursorPos},
        {"sendCursorEnter", "(Z)V", (void *) Java_com_qomicex_platform_ExecBridge_sendCursorEnter},
        {"sendMouseButton", "(III)V", (void *) Java_com_qomicex_platform_ExecBridge_sendMouseButton},
        {"sendScroll", "(DD)V", (void *) Java_com_qomicex_platform_ExecBridge_sendScroll},
        {"sendScreenSize", "(II)V", (void *) Java_com_qomicex_platform_ExecBridge_sendScreenSize},
        {"setGrabbing", "(Z)V", (void *) Java_com_qomicex_platform_ExecBridge_setGrabbing},
        {"setWindowAttrib", "(II)V", (void *) Java_com_qomicex_platform_ExecBridge_setWindowAttrib},
        {"getContentScale", "()F", (void *) Java_com_qomicex_platform_ExecBridge_getContentScale},
        {"getClipboard", "()Ljava/lang/String;", (void *) Java_com_qomicex_platform_ExecBridge_getClipboard},
        {"setClipboard", "(Ljava/lang/String;)V", (void *) Java_com_qomicex_platform_ExecBridge_setClipboard},
        {"setGamepadButton", "(IZ)V", (void *) Java_com_qomicex_platform_ExecBridge_setGamepadButton},
        {"setGamepadAxis", "(IF)V", (void *) Java_com_qomicex_platform_ExecBridge_setGamepadAxis},
        {"resetGamepad", "()V", (void *) Java_com_qomicex_platform_ExecBridge_resetGamepad}
};

static void registerFunctions(JNIEnv *env) {
    if (env == NULL) return;
    jclass bridge_class = (*env)->FindClass(env, "com/qomicex/platform/ExecBridge");
    if (bridge_class == NULL) {
        (*env)->ExceptionClear(env);
        LOGE("ExecBridge class not found for RegisterNatives");
        return;
    }
    if ((*env)->RegisterNatives(env, bridge_class, exec_bridge_fcns,
                                sizeof(exec_bridge_fcns) / sizeof(exec_bridge_fcns[0])) != 0) {
        LOGE("RegisterNatives ExecBridge failed");
        (*env)->ExceptionClear(env);
    }
    (*env)->DeleteLocalRef(env, bridge_class);
}

JNIEXPORT jlong JNICALL
Java_org_lwjgl_glfw_GLFW_internalGetGamepadDataPointer(__attribute__((unused)) JNIEnv *env, __attribute__((unused)) jclass clazz) {
    return (jlong) &pojav_environ->gamepadState;
}

JNIEXPORT jobject JNICALL
Java_org_lwjgl_glfw_CallbackBridge_nativeCreateGamepadButtonBuffer(JNIEnv *env, __attribute__((unused)) jclass clazz) {
    return (*env)->NewDirectByteBuffer(env, &pojav_environ->gamepadState.buttons, sizeof(pojav_environ->gamepadState.buttons));
}

JNIEXPORT jobject JNICALL
Java_org_lwjgl_glfw_CallbackBridge_nativeCreateGamepadAxisBuffer(JNIEnv *env, __attribute__((unused)) jclass clazz) {
    return (*env)->NewDirectByteBuffer(env, &pojav_environ->gamepadState.axes, sizeof(pojav_environ->gamepadState.axes));
}
