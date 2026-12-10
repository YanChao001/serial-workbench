// Exercises direct-child ownership with a trusted tool fixture, independently of the app.
#define _DARWIN_C_SOURCE 1
#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

enum stop_reason { completed, cancelled, timed_out, host_exited };

struct receipt {
    pid_t tool;
    int status;
    int reason;
};

static void require(bool condition, const char *message) {
    if (!condition) {
        fprintf(stderr, "%s\n", message);
        _exit(EXIT_FAILURE);
    }
}

static void make_pipe(int ends[2]) {
    require(pipe(ends) == 0, "pipe failed");
    require(fcntl(ends[0], F_SETFD, FD_CLOEXEC) == 0 &&
                fcntl(ends[1], F_SETFD, FD_CLOEXEC) == 0,
            "could not set close-on-exec");
}

static void read_full(int fd, void *buffer, size_t size) {
    char *next = buffer;
    while (size > 0) {
        const ssize_t count = read(fd, next, size);
        if (count < 0 && errno == EINTR) {
            continue;
        }
        require(count > 0, "expected pipe message was missing or incomplete");
        next += count;
        size -= (size_t)count;
    }
}

static void write_message(int fd, const void *buffer, size_t size) {
    ssize_t count;
    do {
        count = write(fd, buffer, size);
    } while (count < 0 && errno == EINTR);
    require(count == (ssize_t)size, "could not publish pipe message");
}

static int poll_input(int fd, int milliseconds) {
    struct pollfd input = {.fd = fd, .events = POLLIN};
    const int ready = poll(&input, 1, milliseconds);
    require(ready >= 0, "poll failed");
    return ready;
}

static int reap(pid_t child) {
    int status;
    pid_t waited;
    do {
        waited = waitpid(child, &status, 0);
    } while (waited == -1 && errno == EINTR);
    require(waited == child, "waitpid did not reap the expected child");
    return status;
}

static pid_t start_probe(const char *path, const char *command, const char *mode,
                         bool restrict_children, int input, int output) {
    const pid_t child = fork();
    require(child >= 0, "could not start the probe");
    if (child != 0) {
        return child;
    }
    if (input >= 0) {
        require(dup2(input, STDIN_FILENO) == STDIN_FILENO, "could not assign tool stdin");
    }
    if (output >= 0) {
        require(dup2(output, STDOUT_FILENO) == STDOUT_FILENO, "could not assign tool stdout");
    }
    if (restrict_children) {
        const struct rlimit limit = {.rlim_cur = 0, .rlim_max = 0};
        require(setrlimit(RLIMIT_NPROC, &limit) == 0, "could not restrict tool child creation");
    }
    if (mode != NULL) {
        execl(path, path, command, mode, (char *)NULL);
    } else {
        execl(path, path, command, (char *)NULL);
    }
    perror("exec probe");
    _exit(EXIT_FAILURE);
}

static void read_tool_text(int fd, const char *expected, size_t size) {
    char text[8];
    require(size <= sizeof(text), "tool assertion exceeds the read buffer");
    read_full(fd, text, size);
    require(memcmp(text, expected, size) == 0, "unexpected probe output");
}

static void supervise(const char *probe, int control, int report, int guard, bool complete,
                      int control_timeout) {
    alarm(10);
    int output[2];
    make_pipe(output);
    const pid_t tool = start_probe(probe, "run", complete ? "complete" : "wait", true,
                                   guard, output[1]);
    close(output[1]);
    close(guard);
    read_tool_text(output[0], "ready\n", 6);
    if (complete) {
        read_tool_text(output[0], "settled\n", 8);
    }
    write_message(report, &tool, sizeof(tool));

    enum stop_reason reason = completed;
    if (!complete) {
        if (poll_input(control, control_timeout) == 0) {
            reason = timed_out;
        } else {
            char request;
            const ssize_t count = read(control, &request, sizeof(request));
            require(count == 0 || (count == 1 && request == 'C'), "invalid Host request");
            reason = count == 0 ? host_exited : cancelled;
        }
        // The direct child has not been reaped. Its PID cannot be reused here.
        require(kill(tool, SIGKILL) == 0, "could not stop the owned tool");
    }

    const int status = reap(tool);
    close(output[0]);
    const struct receipt result = {.tool = tool, .status = status, .reason = reason};
    write_message(report, &result, sizeof(result));
    _exit(EXIT_SUCCESS);
}

static void run_case(const char *probe, const char *name, enum stop_reason expected) {
    alarm(15);
    int control[2];
    int report[2];
    int guard[2];
    make_pipe(control);
    make_pipe(report);
    make_pipe(guard);

    pid_t host = 0;
    if (expected == host_exited) {
        host = fork();
        require(host >= 0, "could not start the Host stand-in");
        if (host == 0) {
            close(control[0]);
            close(report[0]);
            close(report[1]);
            close(guard[1]);
            // Only this process retains the control writer after the parent closes it.
            // Guard EOF also drains the stand-in if the coordinator fails.
            char unused;
            (void)read(guard[0], &unused, sizeof(unused));
            _exit(EXIT_FAILURE);
        }
        close(control[1]);
    }

    const pid_t owner = fork();
    require(owner >= 0, "could not start the owner");
    if (owner == 0) {
        if (expected != host_exited) {
            close(control[1]);
        }
        close(report[0]);
        close(guard[1]);
        supervise(probe, control[0], report[1], guard[0], expected == completed,
                  expected == timed_out ? 750 : 5000);
    }
    close(control[0]);
    close(report[1]);
    close(guard[0]);

    pid_t ready_tool;
    read_full(report[0], &ready_tool, sizeof(ready_tool));
    require(ready_tool > 0, "owner did not report a valid direct child");
    require(poll_input(report[0], 25) == 0, "owner reported a terminal result too early");
    if (expected == completed) {
        write_message(guard[1], "F", 1);
    }
    if (expected == cancelled) {
        write_message(control[1], "C", 1);
    }
    if (expected == host_exited) {
        require(kill(host, SIGKILL) == 0, "could not kill the Host stand-in");
        const int status = reap(host);
        require(WIFSIGNALED(status) && WTERMSIG(status) == SIGKILL,
                "Host stand-in did not exit via SIGKILL");
    }

    struct receipt result;
    read_full(report[0], &result, sizeof(result));
    const int owner_status = reap(owner);
    require(WIFEXITED(owner_status) && WEXITSTATUS(owner_status) == EXIT_SUCCESS,
            "owner did not exit successfully");
    require(result.tool == ready_tool && result.reason == (int)expected,
            "owner returned an unexpected child or stop reason");
    if (expected == completed) {
        require(WIFEXITED(result.status) && WEXITSTATUS(result.status) == 23,
                "natural completion did not preserve the tool exit status");
    } else {
        require(WIFSIGNALED(result.status) && WTERMSIG(result.status) == SIGKILL,
                "owner did not reap the tool after SIGKILL");
    }
    if (expected != host_exited) {
        close(control[1]);
    }
    close(report[0]);
    close(guard[1]);
    alarm(0);
    printf("%s: reaped direct child %ld (%s)\n", name, (long)ready_tool,
           expected == completed ? "exit 23" : "SIGKILL");
    fflush(stdout);
}

int main(int argc, char **argv) {
    require(argc == 2 && argv[1][0] == '/', "expected an absolute path to the probe");
    require(getuid() != 0 && geteuid() != 0, "requires non-root real and effective user IDs");
    require(signal(SIGPIPE, SIG_IGN) != SIG_ERR, "could not ignore SIGPIPE");
    // Keep dead children waitable even if the launcher ignored SIGCHLD. The watchdog
    // must also remain armed if the launcher blocked or ignored SIGALRM.
    struct sigaction default_action = {.sa_handler = SIG_DFL};
    sigset_t watchdog;
    require(sigemptyset(&default_action.sa_mask) == 0 &&
                sigaction(SIGCHLD, &default_action, NULL) == 0 &&
                sigaction(SIGALRM, &default_action, NULL) == 0 &&
                sigemptyset(&watchdog) == 0 && sigaddset(&watchdog, SIGALRM) == 0 &&
                sigprocmask(SIG_UNBLOCK, &watchdog, NULL) == 0,
            "could not initialize child reaping and the watchdog");
    struct rlimit original;
    require(getrlimit(RLIMIT_NPROC, &original) == 0, "could not read the coordinator limit");
    alarm(10);
    const int baseline = reap(start_probe(argv[1], "baseline", NULL, false, -1, -1));
    require(WIFEXITED(baseline) && WEXITSTATUS(baseline) == 0, "unrestricted baseline failed");
    const int check = reap(start_probe(argv[1], "check", NULL, true, -1, -1));
    require(WIFEXITED(check) && WEXITSTATUS(check) == 0, "child creation restrictions failed");
    puts("child creation: baseline allowed, restricted fork/vfork/posix_spawn returned EAGAIN, hard-limit raise returned EPERM");
    fflush(stdout);
    run_case(argv[1], "complete with tool output claiming settlement", completed);
    run_case(argv[1], "cancel", cancelled);
    run_case(argv[1], "timeout", timed_out);
    run_case(argv[1], "abrupt Host exit", host_exited);
    struct rlimit final;
    require(getrlimit(RLIMIT_NPROC, &final) == 0 && final.rlim_cur == original.rlim_cur &&
                final.rlim_max == original.rlim_max,
            "tool provisioning changed the coordinator limit");
    puts("coordinator process limit unchanged");
    return EXIT_SUCCESS;
}
