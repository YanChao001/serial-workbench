"""Apply an agreed CSI size stream to one private Linux PTY and read the slave."""

import fcntl
import os
import re
import struct
import sys
import termios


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
            rows, cols = map(int, report.groups())
            dimensions = struct.pack("HHHH", rows, cols, 0, 0)
            fcntl.ioctl(master, termios.TIOCSWINSZ, dimensions)
            width, height = os.get_terminal_size(slave)
            if (width, height) != (cols, rows):
                raise RuntimeError("PTY size did not follow the report")
            print(width, height)
            offset = report.end()
    finally:
        os.close(slave)
        os.close(master)


SIZE = re.compile(rb"\x1b\[8;([1-9][0-9]{0,4});([1-9][0-9]{0,4})t")

if __name__ == "__main__":
    resize(sys.stdin.buffer.read())
