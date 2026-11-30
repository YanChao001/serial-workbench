"""Execute the emitted program against isolated file backends and injected I/O faults."""

import contextlib
import errno
import io
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace


class VfsFat:
    def __init__(self, target, fault=None, relative="/new.bin"):
        self.target = target
        self.fault = fault
        self.relative = relative
        self.calls = []

    def stat(self, path):
        parent = self.relative.rpartition("/")[0] or "/"
        if path == parent:
            self.calls.append("stat parent")
            if self.fault == "missing parent":
                raise OSError(errno.ENOENT, "parent removed")
            return self.target.parent.stat()
        assert path == self.relative
        self.calls.append("stat")
        if self.fault == "verify deletion" and "remove" in self.calls:
            raise OSError(errno.EIO, "device fault during confirmation")
        return self.target.stat()

    def remove(self, path):
        assert path == self.relative
        self.calls.append("remove")
        if self.fault == "readonly":
            raise OSError(errno.EROFS, "read-only filesystem")
        if self.fault == "denied":
            raise OSError(errno.EACCES, "file permissions changed")
        if self.target.is_dir():
            self.target.rmdir()
        else:
            self.target.unlink()
        if self.fault == "recreated":
            self.target.write_bytes(b"replacement")
        if self.fault == "remove after unlink":
            raise OSError(errno.EIO, "device fault while syncing deletion")

    def open(self, path, mode):
        assert path == self.relative
        assert mode in ("xb", "rb")
        self.calls.append(mode)
        if mode == "xb" and self.fault == "collision":
            self.target.write_bytes(b"existing")
        if mode == "xb" and self.fault == "open":
            self.target.open("xb").close()
            raise OSError(errno.ENOSPC, "device fault during open")
        if mode == "rb" and self.fault == "readback":
            with self.target.open("ab") as file:
                file.write(b"!")
        return self.stream(mode)

    @contextlib.contextmanager
    def stream(self, mode):
        with self.target.open(mode) as file:
            yield Stream(file, self.calls, self.fault if mode == "xb" else None)
        self.calls.append("close " + mode)
        if mode == "xb" and self.fault == "close":
            raise OSError(errno.EIO, "device fault during close")


class VfsLfs1(VfsFat):
    pass


class VfsLfs2(VfsFat):
    pass


class UnverifiedVfs:
    def stat(self, path):
        raise AssertionError("Unsupported VFS was touched")

    open = stat
    remove = stat


class Stream:
    def __init__(self, file, calls, fault):
        self.file = file
        self.calls = calls
        self.fault = fault

    def write(self, data):
        self.calls.append("write")
        if self.fault == "short":
            return self.file.write(data[:2])
        return self.file.write(data)

    def flush(self):
        self.calls.append("flush")
        if self.fault == "flush":
            raise OSError(errno.EIO, "device fault during flush")
        self.file.flush()

    def read(self, size):
        self.calls.append(("read", size))
        return self.file.read(size)


def run(program, mount):
    sys.modules["vfs"] = SimpleNamespace(
        VfsFat=VfsFat, VfsLfs1=VfsLfs1, VfsLfs2=VfsLfs2, mount=mount
    )
    console = io.StringIO()
    with contextlib.redirect_stdout(console):
        exec(program, {})
    return console.getvalue().strip()


def verify_create(program, empty, mount_path, directory):
    data = bytes((0, 4, 255, 10))
    for index, backend in enumerate((VfsFat, VfsLfs1, VfsLfs2)):
        target = directory / str(index)
        fs = backend(target)
        assert run(program, lambda: [(UnverifiedVfs(), "/flas"), (fs, "/flash")]) == "C|4"
        assert target.read_bytes() == data
        assert fs.calls == ["stat", "xb", "write", "flush", "close xb", "rb", ("read", 5), "close rb"]
        fs.calls.clear()
        assert run(program, lambda: [(fs, "/flash")]) == "E"
        assert fs.calls == ["stat"] and target.read_bytes() == data

    root_file = directory / "root"
    root = VfsLfs2(root_file, relative="/flash/new.bin")
    assert run(empty, lambda: [(root, "/")]) == "C|0"
    assert root_file.read_bytes() == b""
    assert run(mount_path, lambda: [(root, "/flash")]) == "E"
    assert run(program, lambda: [(UnverifiedVfs(), "/flash"), (root, "/")]) == "S"
    assert run(program, lambda _: None) == "S"

    existing_directory = directory / "existing"
    existing_directory.mkdir()
    fs = VfsFat(existing_directory)
    assert run(program, lambda: [(fs, "/flash")]) == "E"
    assert fs.calls == ["stat"] and existing_directory.is_dir()

    for fault, contents, reply in (
        ("collision", b"existing", "E"),
        ("open", b"", "U"),
        ("short", data[:2], "U"),
        ("flush", data, "U"),
        ("close", data, "U"),
        ("readback", data + b"!", "U"),
    ):
        target = directory / fault
        fs = VfsFat(target, fault)
        assert run(program, lambda: [(fs, "/flash")]) == reply, fault
        assert target.read_bytes() == contents, fault
        assert fs.calls.count("xb") == 1, fault
        assert fs.calls.count("rb") == (1 if fault == "readback" else 0), fault


def verify_delete(program, mount_path, alias, directory):
    sibling = directory / "sibling"
    sibling.write_bytes(b"keep")
    for index, backend in enumerate((VfsFat, VfsLfs1, VfsLfs2)):
        target = directory / f"deletion-{index}"
        target.write_bytes(b"remove")
        fs = backend(target)
        assert run(program, lambda: [(fs, "/flash")]) == "D"
        assert fs.calls == ["stat", "remove", "stat", "stat parent"]
        assert not target.exists() and sibling.read_bytes() == b"keep"
        fs.calls.clear()
        assert run(program, lambda: [(fs, "/flash")]) == "M"
        assert fs.calls == ["stat", "stat parent"]
        target.mkdir()
        fs.calls.clear()
        assert run(program, lambda: [(fs, "/flash")]) == "N"
        assert fs.calls == ["stat"] and target.is_dir()
        assert run(mount_path, lambda: [(fs, "/flash")]) == "N"
        assert fs.calls == ["stat"]

    target = directory / "alias"
    target.write_bytes(b"keep")
    fs = VfsFat(target, relative="/new.bin.")
    assert run(alias, lambda: [(fs, "/flash")]) == "P"
    assert fs.calls == [] and target.read_bytes() == b"keep"
    assert run(program, lambda: [(UnverifiedVfs(), "/flash")]) == "S"

    for fault, contents in (
        ("readonly", b"remove"),
        ("denied", b"remove"),
        ("remove after unlink", None),
        ("verify deletion", None),
        ("missing parent", None),
        ("recreated", b"replacement"),
    ):
        target = directory / fault
        target.write_bytes(b"remove")
        fs = VfsLfs2(target, fault)
        assert run(program, lambda: [(fs, "/flash")]) == "U", fault
        assert fs.calls.count("remove") == 1, fault
        if contents is None:
            assert not target.exists(), fault
        else:
            assert target.read_bytes() == contents, fault

    original = directory / "before remount"
    original.write_bytes(b"remove")
    original_fs = VfsLfs2(original)
    replacement = VfsLfs2(sibling)
    mounts = iter(([(original_fs, "/flash")], [(replacement, "/flash")]))
    assert run(program, lambda: next(mounts)) == "U"
    assert original_fs.calls == ["stat", "remove"]
    assert replacement.calls == [] and sibling.read_bytes() == b"keep"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        programs = json.load(sys.stdin)
        verify_create(*programs[:3], Path(directory))
        verify_delete(*programs[3:], Path(directory))
    print("isolated generated-program checks passed")
