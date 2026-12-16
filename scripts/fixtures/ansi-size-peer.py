"""Apply agreed CSI reports to one private Linux PTY, optionally running Vim."""

import errno
import fcntl
import os
import pty
import re
import select
import struct
import sys
import termios


SIZE = re.compile(rb"\x1b\[8;([1-9][0-9]{0,4});([1-9][0-9]{0,4})t")


def apply_size(fd, report):
    rows, cols = map(int, report.groups())
    dimensions = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, dimensions)
    return cols, rows


def resize(stream):
    master, slave = os.openpty()
    try:
        if not os.isatty(slave) or not stream:
            raise ValueError("Missing terminal or size report")
        offset = 0
        while offset < len(stream):
            report = SIZE.match(stream, offset)
            if report is None:
                raise ValueError("Unexpected keyboard data")
            expected = apply_size(master, report)
            if os.get_terminal_size(slave) != expected:
                raise RuntimeError("PTY size did not follow the report")
            print(*expected)
            offset = report.end()
    finally:
        os.close(slave)
        os.close(master)


def read_command():
    # One browser action at a time. Do not read ahead across select() calls.
    data = bytearray()
    while len(data) < 16:
        byte = os.read(0, 1)
        if not byte:
            raise EOFError("Missing terminal command")
        data.extend(byte)
        if data == b":qa!\r":
            return None
        if byte == b"t":
            match = SIZE.fullmatch(data)
            if match:
                return match
            break
    raise ValueError("Unexpected terminal command")


def run_vim():
    initial = read_command()
    if initial is None:
        raise ValueError("Missing initial size")
    pid, master = pty.fork()
    if pid == 0:
        apply_size(0, initial)
        os.execvp("vim", [
            "vim", "-N", "-u", "NONE", "-i", "NONE", "-n", "-X", "--noplugin",
            "-c", "set shortmess+=I nomodeline noruler laststatus=2 t_RV= t_u7= t_RF= t_RB=",
            "-c", "set statusline=SWB:%{&columns}x%{&lines}",
        ])
    try:
        while True:
            ready, _, _ = select.select([0, master], [], [])
            if master in ready:
                try:
                    output = os.read(master, 16384)
                except OSError as error:
                    if error.errno != errno.EIO:
                        raise
                    break
                if not output:
                    break
                sys.stdout.buffer.write(output)
                sys.stdout.buffer.flush()
            if 0 in ready:
                command = read_command()
                if command is None:
                    os.write(master, b":qa!\r")
                else:
                    apply_size(master, command)
    finally:
        os.close(master)
        _, status = os.waitpid(pid, 0)
    sys.exit(os.waitstatus_to_exitcode(status))


if __name__ == "__main__":
    if sys.argv[1:] == ["--vim"]:
        run_vim()
    else:
        resize(sys.stdin.buffer.read())
