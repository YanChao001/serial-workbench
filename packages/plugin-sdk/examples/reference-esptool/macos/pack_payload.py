"""Build the import archive for the standalone macOS esptool executable."""

import argparse
import hashlib
import io
import json
import stat
import tarfile
import zipfile
from pathlib import Path, PurePosixPath


HERE = Path(__file__).resolve().parent
OMIT_DIRECTORIES = {"__pycache__", "site-packages", "test", "tests"}
OMIT_STDLIB = {"ensurepip", "idlelib", "tkinter", "turtledemo", "venv"}
STUB_DIRECTORY = "esptool/targets/stub_flasher/"


def open_source(sources, pin):
    source = sources / pin["file"]
    with source.open("rb") as stream:
        data = stream.read(pin["bytes"] + 1)
    if len(data) != pin["bytes"] or hashlib.sha256(data).hexdigest() != pin["sha256"]:
        raise ValueError(f"Unexpected source archive size or digest: {source.name}")
    return tarfile.open(fileobj=io.BytesIO(data), mode="r:*")


def read_member(archive, member):
    if isinstance(member, str):
        member = archive.getmember(member)
    if not member.isfile():
        raise ValueError(f"Source member must be a regular file: {member.name}")
    with archive.extractfile(member) as stream:
        return stream.read()


def add_file(entries, name, data):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or name != path.as_posix():
        raise ValueError(f"Invalid payload path: {name}")
    if name in entries:
        raise ValueError(f"Duplicate payload path: {name}")
    entries[name] = data


def add_notices(entries, archive, pin, destination):
    for notice in pin["notices"]:
        source = notice["member"]
        add_file(entries, f"{destination}/{PurePosixPath(source).name}", read_member(archive, source))


def add_stdlib(entries, sources, stdlib, pin):
    prefix = f"Python-{pin['version']}/Lib/"
    with open_source(sources, pin) as archive:
        for member in archive.getmembers():
            if not member.name.startswith(prefix) or not member.name.endswith(".py"):
                continue
            name = member.name.removeprefix(prefix)
            parts = PurePosixPath(name).parts
            if parts[0] in OMIT_STDLIB or OMIT_DIRECTORIES.intersection(parts):
                continue
            expected = read_member(archive, member)
            if stdlib.joinpath(*parts).read_bytes() != expected:
                raise ValueError(f"CPython Lib file differs from the pinned source: {name}")
            add_file(entries, name, expected)
        add_notices(entries, archive, pin, "notices/cpython")
    if "encodings/__init__.py" not in entries:
        raise ValueError("The pinned source is missing the CPython standard library")


def add_package(entries, sources, distribution, pin):
    root = pin["file"].removesuffix(".tar.gz")
    module_dir = pin["moduleDirectory"]
    module = PurePosixPath(module_dir).name
    source_prefix = f"{root}/{module_dir}/"
    metadata_dir = f"{distribution.replace('-', '_')}-{pin['version']}.dist-info"
    with open_source(sources, pin) as archive:
        for member in archive.getmembers():
            if not member.isfile() or not member.name.startswith(source_prefix):
                continue
            name = f"{module}/{member.name.removeprefix(source_prefix)}"
            python_source = name.endswith(".py") and not OMIT_DIRECTORIES.intersection(PurePosixPath(name).parts)
            if python_source or (module == "esptool" and name.startswith(STUB_DIRECTORY)):
                add_file(entries, name, read_member(archive, member))
        add_file(entries, f"{metadata_dir}/METADATA", read_member(archive, f"{root}/PKG-INFO"))
        add_notices(entries, archive, pin, f"{metadata_dir}/licenses")
    if f"{module}/__init__.py" not in entries:
        raise ValueError(f"Source archive is missing its Python package: {module}")


def build_payload(args):
    pins = json.loads((HERE / "payload-inputs.json").read_text(encoding="utf-8"))
    if pins["schemaVersion"] != 1:
        raise ValueError("Unsupported esptool payload input schema")

    entries = {}
    add_stdlib(entries, args.sources, args.stdlib, pins["runtimeSources"]["cpython"])
    for distribution, pin in pins["packages"].items():
        add_package(entries, args.sources, distribution, pin)
    notice_sources = {"openssl": pins["runtimeSources"]["openssl"], **pins["stubSources"]}
    for source_id, pin in notice_sources.items():
        with open_source(args.sources, pin) as archive:
            add_notices(entries, archive, pin, f"notices/{source_id}")
    if not any(name.startswith(STUB_DIRECTORY) and name.endswith(".json") for name in entries):
        raise ValueError("The esptool source is missing chip stub data")
    add_file(entries, "swb_esptool.py", (HERE / "swb_esptool.py").read_bytes())

    contents = io.BytesIO()
    with zipfile.ZipFile(contents, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(info, data)
    with args.output.open("xb") as output:
        output.write(contents.getbuffer())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", required=True, type=Path, help="directory containing the pinned archives")
    parser.add_argument("--stdlib", required=True, type=Path, help="Lib directory extracted from pinned CPython")
    parser.add_argument("--output", required=True, type=Path, help="new Python payload ZIP")
    args = parser.parse_args()
    try:
        build_payload(args)
    except (KeyError, OSError, ValueError, tarfile.TarError) as error:
        parser.exit(1, f"esptool payload failed: {error}\n")


if __name__ == "__main__":
    main()
