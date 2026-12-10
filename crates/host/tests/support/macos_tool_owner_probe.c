// External tool fixture for the Darwin process ownership preflight.
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE 1
#else
#define _DEFAULT_SOURCE 1
#endif

#include <errno.h>
#include <inttypes.h>
#include <spawn.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

static bool wait_for_success(pid_t child) {
    int status;
    pid_t waited;
    do {
        waited = waitpid(child, &status, 0);
    } while (waited == -1 && errno == EINTR);
    if (waited == -1) {
        perror("waitpid");
        return false;
    }
    if (waited != child || !WIFEXITED(status) || WEXITSTATUS(status) != 0) {
        fputs("child did not exit successfully\n", stderr);
        return false;
    }
    return true;
}

static bool baseline(void) {
    pid_t child = fork();
    if (child == 0) {
        _exit(EXIT_SUCCESS);
    }
    if (child == -1) {
        perror("baseline fork");
        return false;
    }
    return wait_for_success(child);
}

static bool verify_limit(void) {
    if (getuid() == 0 || geteuid() == 0) {
        fputs("the probe requires non-root real and effective user IDs\n", stderr);
        return false;
    }
    struct rlimit limit;
    if (getrlimit(RLIMIT_NPROC, &limit) == -1) {
        perror("getrlimit(RLIMIT_NPROC)");
        return false;
    }
    if (limit.rlim_cur != 0 || limit.rlim_max != 0) {
        fprintf(stderr, "RLIMIT_NPROC must be 0/0, got %ju/%ju\n",
                (uintmax_t)limit.rlim_cur, (uintmax_t)limit.rlim_max);
        return false;
    }
    return true;
}

static bool expect_denied(const char *operation, pid_t child, int error) {
    if (child > 0) {
        // Every launch in this fixture runs a child that exits immediately.
        wait_for_success(child);
        fprintf(stderr, "%s unexpectedly created a child\n", operation);
        return false;
    }
    if (error != EAGAIN) {
        fprintf(stderr, "%s returned %d (%s), expected EAGAIN\n",
                operation, error, strerror(error));
        return false;
    }
    return true;
}

static bool hard_limit_stays_zero(void) {
    const struct rlimit raised = {.rlim_cur = 0, .rlim_max = 1};
    if (setrlimit(RLIMIT_NPROC, &raised) == 0) {
        fputs("setrlimit unexpectedly raised the hard limit\n", stderr);
        return false;
    }
    const int error = errno;
    if (error != EPERM) {
        fprintf(stderr, "setrlimit returned %d (%s), expected EPERM\n", error, strerror(error));
        return false;
    }
    return verify_limit();
}

static bool check(void) {
    if (!verify_limit()) {
        return false;
    }

    pid_t child = fork();
    if (child == 0) {
        _exit(EXIT_SUCCESS);
    }
    const bool fork_denied = expect_denied("fork", child, child == -1 ? errno : 0);

#if defined(__APPLE__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#endif
    child = vfork();
#if defined(__APPLE__)
#pragma clang diagnostic pop
#endif
    if (child == 0) {
        _exit(EXIT_SUCCESS);
    }
    const bool vfork_denied = expect_denied("vfork", child, child == -1 ? errno : 0);

    char executable[] = "/usr/bin/true";
    char *const arguments[] = {executable, NULL};
    char *const environment[] = {NULL};
    child = -1;
    const int spawn_error = posix_spawn(&child, executable, NULL, NULL, arguments, environment);
    const bool spawn_denied = expect_denied("posix_spawn", spawn_error == 0 ? child : -1,
                                            spawn_error);
    const bool limit_unchanged = hard_limit_stays_zero();
    return fork_denied && vfork_denied && spawn_denied && limit_unchanged;
}

static int run(bool complete) {
    if (!verify_limit()) {
        return EXIT_FAILURE;
    }
    if (fputs("ready\n", stdout) == EOF || fflush(stdout) == EOF) {
        perror("publish readiness");
        return EXIT_FAILURE;
    }
    if (complete) {
        // A supervisor must distinguish this tool output from its own receipt.
        if (fputs("settled\n", stdout) == EOF || fflush(stdout) == EOF) {
            perror("publish tool output");
            return EXIT_FAILURE;
        }
    }
    // The coordinator releases normal completion with 'F' or closes the pipe for cleanup.
    unsigned char byte;
    ssize_t received;
    do {
        received = read(STDIN_FILENO, &byte, sizeof(byte));
    } while (received == -1 && errno == EINTR);
    if (received == -1) {
        perror("read tool cleanup pipe");
        return EXIT_FAILURE;
    }
    if (received == 0) {
        return 24;
    }
    if (complete && byte == 'F') {
        return 23;
    }
    fprintf(stderr, "unexpected tool guard byte: 0x%02x\n", (unsigned int)byte);
    return EXIT_FAILURE;
}

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "baseline") == 0) {
        return baseline() ? EXIT_SUCCESS : EXIT_FAILURE;
    }
    if (argc == 2 && strcmp(argv[1], "check") == 0) {
        return check() ? EXIT_SUCCESS : EXIT_FAILURE;
    }
    if (argc == 3 && strcmp(argv[1], "run") == 0) {
        if (strcmp(argv[2], "complete") == 0) {
            return run(true);
        }
        if (strcmp(argv[2], "wait") == 0) {
            return run(false);
        }
    }
    fputs("usage: macos_tool_owner_probe baseline|check|run complete|run wait\n", stderr);
    return EXIT_FAILURE;
}
