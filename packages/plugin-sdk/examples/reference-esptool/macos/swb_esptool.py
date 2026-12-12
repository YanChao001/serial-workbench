"""Entry point for the signed macOS esptool command."""

import os
import posixpath
import re
import stat
import sys
from importlib import resources
from pathlib import Path
from tempfile import TemporaryDirectory


SECTOR_SIZE = 4096
FLASH_LIMIT = 128 * 1024 * 1024
FIRMWARE_NAME = "firmware.bin"


def _write_offset(arguments):
    if arguments == ["version"]:
        return None
    if (
        len(arguments) != 7
        or arguments[:3] != ["--chip", "auto", "--port"]
        or arguments[4] != "write-flash"
    ):
        raise ValueError("Expected version or one serial write-flash request")
    port = arguments[3]
    if posixpath.dirname(port) != "/dev" or posixpath.basename(port) in {
        "", ".", ".."
    }:
        raise ValueError("Expected an absolute serial device under /dev")
    if arguments[6] != FIRMWARE_NAME and not Path(arguments[6]).is_absolute():
        raise ValueError("Expected an absolute firmware file path or the staged firmware.bin")
    if not re.fullmatch(r"0x[0-9a-fA-F]{1,8}", arguments[5]):
        raise ValueError("Expected a hexadecimal firmware offset")
    offset = int(arguments[5], 16)
    if offset % SECTOR_SIZE or offset >= FLASH_LIMIT:
        raise ValueError("Firmware offset is outside the aligned flash range")
    return offset


def _snapshot_firmware(source, destination, offset):
    # Match the opened file to the regular path inspected before opening it.
    # A swapped FIFO cannot block the open on macOS.
    expected = os.lstat(source)
    if not stat.S_ISREG(expected.st_mode):
        raise ValueError("Expected a regular firmware file")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0)
    flags |= getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with open(source, "rb", opener=lambda path, _: os.open(path, flags)) as firmware:
        opened = os.fstat(firmware.fileno())
        if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(expected, opened):
            raise ValueError("Firmware file changed while opening it")
        if not 0 < opened.st_size <= FLASH_LIMIT - offset:
            raise ValueError("Firmware length is outside the flash range")
        first = firmware.read(1)
        if first == b":":
            raise ValueError("Choose an original raw binary firmware image")
        if not first:
            raise ValueError("Firmware file changed while reading it")
        with destination.open("xb") as snapshot:
            snapshot.write(first)
            remaining = opened.st_size - 1
            while remaining:
                block = firmware.read(min(remaining, 64 * 1024))
                if not block:
                    raise ValueError("Firmware file changed while reading it")
                snapshot.write(block)
                remaining -= len(block)
        finished = os.fstat(firmware.fileno())
        if (finished.st_size, finished.st_mtime_ns) != (
            opened.st_size,
            opened.st_mtime_ns,
        ):
            raise ValueError("Firmware file changed while reading it")
    destination.chmod(stat.S_IRUSR)


def _stage_stubs(directory):
    from esptool.loader import StubFlasher

    # esptool 5.7.0 reads its stub resources using ordinary file paths.
    packaged = resources.files("esptool").joinpath("targets", "stub_flasher")
    directory.mkdir()
    for version in ("1", "2"):
        target = directory / version
        target.mkdir()
        for stub in packaged.joinpath(version).iterdir():
            if stub.is_file() and re.fullmatch(r"[0-9a-z_-]+\.json", stub.name):
                (target / stub.name).write_bytes(stub.read_bytes())
    return StubFlasher


def _delegate(arguments, directory, *, write_flash):
    config = directory / "esptool.cfg"
    config.write_bytes(b"[esptool]\n")
    config.chmod(stat.S_IRUSR)
    os.environ["ESPTOOL_CFGFILE"] = str(config)
    sys.argv = ["esptool", *arguments]

    # Use the upstream console entry so its diagnostics and exit codes are preserved.
    from esptool import _main

    if not write_flash:
        _main()
        return
    stub_directory = directory / "stub_flasher"
    loader = _stage_stubs(stub_directory)
    original = loader.STUB_DIR
    loader.STUB_DIR = str(stub_directory)
    try:
        _main()
    finally:
        loader.STUB_DIR = original


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    try:
        offset = _write_offset(arguments)
    except ValueError as error:
        print(f"esptool: {error}", file=sys.stderr)
        return 2

    original_environment = os.environ.copy()
    original_argv = sys.argv
    try:
        os.environ.clear()
        os.environ.update({"LC_ALL": "C", "NO_COLOR": "1"})
        # Stay inside the Host's stage so it can remove the inputs after forced cancellation.
        working_directory = Path.cwd()
        with TemporaryDirectory(prefix="esptool-", dir=working_directory) as root:
            directory = Path(root)
            if offset is not None:
                snapshot = directory / FIRMWARE_NAME
                source = working_directory / arguments[6]
                try:
                    _snapshot_firmware(source, snapshot, offset)
                except (OSError, ValueError) as error:
                    print(f"esptool: {error}", file=sys.stderr)
                    return 2
                arguments[6] = str(snapshot)
            _delegate(arguments, directory, write_flash=offset is not None)
    finally:
        sys.argv = original_argv
        os.environ.clear()
        os.environ.update(original_environment)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
