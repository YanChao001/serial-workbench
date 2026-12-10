#define _DARWIN_C_SOURCE 1
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

static int read_bytes(int fd, unsigned char *bytes, size_t size) {
    while (size != 0) {
        ssize_t count = read(fd, bytes, size);
        if (count == -1 && errno == EINTR) {
            continue;
        }
        if (count <= 0) {
            return -1;
        }
        bytes += count;
        size -= (size_t)count;
    }
    return 0;
}

static int write_bytes(int fd, const unsigned char *bytes, size_t size) {
    while (size != 0) {
        ssize_t count = write(fd, bytes, size);
        if (count == -1 && errno == EINTR) {
            continue;
        }
        if (count <= 0) {
            return -1;
        }
        bytes += count;
        size -= (size_t)count;
    }
    return 0;
}

static int constraints(void) {
    struct rlimit limit;
    if (geteuid() == 0 || getrlimit(RLIMIT_NPROC, &limit) != 0 ||
        limit.rlim_cur != 0 || limit.rlim_max != 0) {
        return -1;
    }
    pid_t child = fork();
    if (child == 0) {
        _exit(0);
    }
    if (child > 0) {
        while (waitpid(child, NULL, 0) == -1 && errno == EINTR) {}
        return -1;
    }
    return errno == EAGAIN ? 0 : -1;
}

#ifdef SWB_FIXTURE_GUARD
static int wait_for_guard(const uint32_t identity[2]) {
    const char path[] = SWB_FIXTURE_GUARD;
    struct sockaddr_un address = {.sun_len = sizeof(address), .sun_family = AF_UNIX};
    if (sizeof(path) > sizeof(address.sun_path)) {
        return -1;
    }
    memcpy(address.sun_path, path, sizeof(path));
    int guard = socket(AF_UNIX, SOCK_STREAM, 0);
    if (guard == -1 || connect(guard, (const struct sockaddr *)&address, sizeof(address)) != 0 ||
        write_bytes(guard, (const unsigned char *)identity, 2 * sizeof(*identity)) != 0) {
        return -1;
    }
    unsigned char decision;
    ssize_t count;
    do {
        count = read(guard, &decision, 1);
    } while (count == -1 && errno == EINTR);
    close(guard);
    if (count == 0) {
        return 0;
    }
    return count == 1 && decision == 'G' ? 1 : -1;
}
#endif

int main(int argc, char *argv[]) {
    if (constraints() != 0) {
        fputs("missing non-root tool constraint\n", stderr);
        return 2;
    }
    if (argc == 2 && strcmp(argv[1], "identify") == 0) {
        puts("fixture version 1.0.0");
        return 0;
    }
    if (argc != 5 || strcmp(argv[1], "program") != 0 ||
        strncmp(argv[2], "/dev/ttys", 9) != 0 || strncmp(argv[4], "image=", 6) != 0) {
        fputs("unexpected serial fixture arguments\n", stderr);
        return 2;
    }
    int image = open(argv[4] + 6, O_RDONLY | O_NOFOLLOW);
    unsigned char firmware[8], readback[8], trailing;
    if (image == -1 || read_bytes(image, firmware, sizeof(firmware)) != 0 ||
        read(image, &trailing, 1) != 0 || close(image) != 0) {
        fputs("cannot read the exact firmware input\n", stderr);
        return 2;
    }
    // Both supported Darwin targets use little-endian uint32_t.
    uint32_t identity[] = {(uint32_t)getpid(), (uint32_t)getppid()};
#ifdef SWB_FIXTURE_GUARD
    int permitted = wait_for_guard(identity);
    if (permitted <= 0) {
        return permitted == 0 ? 0 : 2;
    }
#endif
    int port = open(argv[2], O_RDWR | O_NOCTTY | O_NONBLOCK | O_NOFOLLOW);
    struct termios settings;
    if (port == -1 || tcgetattr(port, &settings) != 0) {
        perror("open fixture PTY");
        return 2;
    }
    cfmakeraw(&settings);
    settings.c_cc[VMIN] = 1;
    settings.c_cc[VTIME] = 0;
    if (tcsetattr(port, TCSANOW, &settings) != 0 || fcntl(port, F_SETFL, 0) != 0) {
        perror("configure fixture PTY");
        return 2;
    }
    if (write_bytes(port, (const unsigned char *)identity, sizeof(identity)) != 0 ||
        write_bytes(port, firmware, sizeof(firmware)) != 0 ||
        read_bytes(port, readback, sizeof(readback)) != 0 ||
        memcmp(readback, firmware, sizeof(firmware)) != 0 || close(port) != 0) {
        fputs("firmware peer readback did not match\n", stderr);
        return 2;
    }
    puts("Programmed 100");
    puts("Fixture readback verified");
    return 0;
}
