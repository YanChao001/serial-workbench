#define PY_SSIZE_T_CLEAN
#include <Python.h>

#include <errno.h>
#include <limits.h>
#include <mach-o/getsect.h>
#include <mach-o/ldsyms.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define MAX_PAYLOAD_BYTES (48UL * 1024 * 1024)
#define PAYLOAD_NAME "/.swb-esptool-python.XXXXXX"

static int write_payload(int descriptor, const unsigned char *bytes, size_t size)
{
    while (size != 0) {
        ssize_t count = write(descriptor, bytes, size);
        if (count < 0 && errno == EINTR) {
            continue;
        }
        if (count <= 0) {
            if (count == 0) {
                errno = EIO;
            }
            return -1;
        }
        bytes += count;
        size -= (size_t)count;
    }
    return fchmod(descriptor, S_IRUSR);
}

static int stage_payload(char path[PATH_MAX])
{
    unsigned long size = 0;
    const unsigned char *bytes = getsectiondata(
        &_mh_execute_header, "__TEXT", "__swb_python", &size
    );
    if (bytes == NULL || size == 0 || size > MAX_PAYLOAD_BYTES) {
        errno = EINVAL;
        return -1;
    }

    // The tool owner runs in its private staging directory and owns its removal.
    if (getcwd(path, PATH_MAX - sizeof(PAYLOAD_NAME) + 1) == NULL) {
        return -1;
    }
    size_t directory_length = strlen(path);
    memcpy(path + directory_length, PAYLOAD_NAME, sizeof(PAYLOAD_NAME));

    int descriptor = mkstemp(path);
    if (descriptor == -1) {
        return -1;
    }
    int result = write_payload(descriptor, bytes, size);
    int error = errno;
    if (close(descriptor) == -1 && result == 0) {
        result = -1;
        error = errno;
    }
    if (result == -1) {
        unlink(path);
        errno = error;
    }
    return result;
}

static PyStatus initialize_python(int argc, char **argv, const char *payload)
{
    PyPreConfig preconfig;
    PyPreConfig_InitIsolatedConfig(&preconfig);
    preconfig.utf8_mode = 1;
    PyStatus status = Py_PreInitialize(&preconfig);
    if (PyStatus_Exception(status)) {
        return status;
    }

    PyConfig config;
    PyConfig_InitIsolatedConfig(&config);
    config.site_import = 0;
    config.write_bytecode = 0;
    config.buffered_stdio = 0;
    config.module_search_paths_set = 1;

    wchar_t *zip = Py_DecodeLocale(payload, NULL);
    if (zip == NULL) {
        PyConfig_Clear(&config);
        return PyStatus_Error("Cannot decode the private Python runtime path");
    }
    status = PyWideStringList_Append(&config.module_search_paths, zip);
    PyMem_RawFree(zip);
    if (!PyStatus_Exception(status)) {
        status = PyConfig_SetBytesArgv(&config, argc, argv);
    }
    if (!PyStatus_Exception(status)) {
        status = PyConfig_SetString(&config, &config.run_module, L"swb_esptool");
    }
    if (!PyStatus_Exception(status)) {
        status = Py_InitializeFromConfig(&config);
    }
    PyConfig_Clear(&config);
    return status;
}

int main(int argc, char **argv)
{
    char payload[PATH_MAX];
    if (stage_payload(payload) == -1) {
        perror("esptool private Python runtime");
        return 1;
    }
    PyStatus status = initialize_python(argc, argv, payload);
    if (PyStatus_Exception(status)) {
        unlink(payload);
        Py_ExitStatusException(status);
    }
    int result = Py_RunMain();
    if (unlink(payload) == -1 && result == 0) {
        perror("esptool private Python runtime cleanup");
        return 1;
    }
    return result;
}
