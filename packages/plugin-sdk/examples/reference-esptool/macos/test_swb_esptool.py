import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

import swb_esptool


class EntryTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        original = Path.cwd()
        self.addCleanup(os.chdir, original)
        self.directory = Path(directory.name)
        os.chdir(self.directory)
        self.firmware = self.directory / "firmware 甲.bin"
        self.firmware.write_bytes(b"\x01\x07\xfe")
        self.arguments = [
            "--chip",
            "auto",
            "--port",
            "/dev/ttys001",
            "write-flash",
            "0x10000",
            str(self.firmware),
        ]

    def rejected(self, arguments, message):
        stderr = io.StringIO()
        with patch.dict(sys.modules, {"esptool": None}), redirect_stderr(stderr):
            self.assertEqual(swb_esptool.main(arguments), 2)
        self.assertIn(message, stderr.getvalue())
        self.assertEqual(list(self.directory.glob("esptool-*")), [])

    def test_rejects_extra_cli_flags_and_invalid_paths(self):
        head = self.arguments[:3]
        tail = self.arguments[4:]
        fixed = self.arguments[:5]
        for args, expected in (
            (["version", "--help"], "one serial write-flash request"),
            (["--no-stub", *self.arguments], "one serial write-flash request"),
            ([*self.arguments, "0x20000", str(self.firmware)], "one serial write-flash request"),
            ([*head, "socket://localhost:2217", *tail], "absolute serial"),
            ([*head, "/dev/../etc/config", *tail], "absolute serial"),
            ([*fixed, "0b1000", str(self.firmware)], "hexadecimal firmware offset"),
            ([*fixed, "0x10001", str(self.firmware)], "aligned flash range"),
            ([*self.arguments[:-1], "relative.bin"], "absolute firmware file"),
            ([*self.arguments[:-1], "./firmware.bin"], "absolute firmware file"),
            ([*self.arguments[:-1], "subdir/firmware.bin"], "absolute firmware file"),
            ([*self.arguments[:-1], str(self.directory)], "regular firmware file"),
        ):
            with self.subTest(args=args):
                self.rejected(args, expected)

    def test_rejects_hex_empty_and_erase_range_overflow_before_import(self):
        self.firmware.write_bytes(b":020000040001F9\n:00000001FF\n")
        self.rejected(self.arguments, "original raw binary firmware image")
        self.firmware.write_bytes(b"")
        self.rejected(self.arguments, "Firmware length is outside the flash range")
        self.firmware.write_bytes(b"\xa5" * 4097)
        last_sector = f"0x{swb_esptool.FLASH_LIMIT - 4096:x}"
        self.rejected(
            [*self.arguments[:5], last_sector, self.arguments[-1]],
            "Firmware length is outside the flash range",
        )

    def test_version_is_upstream_with_fixed_configuration(self):
        module = ModuleType("esptool")
        stdout = io.StringIO()
        config_paths = []

        def version():
            self.assertEqual(sys.argv, ["esptool", "version"])
            config = Path(os.environ["ESPTOOL_CFGFILE"])
            self.assertEqual(config.read_bytes(), b"[esptool]\n")
            self.assertEqual(config.parent.parent, self.directory)
            config_paths.append(config)
            self.assertEqual(set(os.environ), {"LC_ALL", "NO_COLOR", "ESPTOOL_CFGFILE"})
            print("5.7.0")

        module._main = version
        with (
            patch.dict(
                os.environ,
                {"ESPTOOL_CFGFILE": "custom.cfg", "ESPRESSIF_IDE_WS": "invalid"},
            ),
            patch.dict(sys.modules, {"esptool": module}),
            redirect_stdout(stdout),
        ):
            self.assertEqual(swb_esptool.main(["version"]), 0)
            self.assertEqual(os.environ["ESPTOOL_CFGFILE"], "custom.cfg")
        self.assertEqual(stdout.getvalue(), "5.7.0\n")
        self.assertFalse(config_paths[0].exists())

    def test_write_delegates_exact_arguments_and_pinned_firmware(self):
        module = ModuleType("esptool")
        loader = ModuleType("esptool.loader")
        loader.StubFlasher = SimpleNamespace(STUB_DIR="upstream")
        packaged = self.directory / "package" / "targets" / "stub_flasher"
        for version in ("1", "2"):
            target = packaged / version
            target.mkdir(parents=True)
            (target / "esp32.json").write_text(version, encoding="utf-8")

        def write():
            self.assertEqual(sys.argv[:-1], ["esptool", *self.arguments[:-1]])
            self.assertNotIn("ESPTOOL_BAUD", os.environ)
            self.firmware.write_bytes(b":not the staged firmware")
            snapshot = Path(sys.argv[-1])
            self.assertNotEqual(snapshot, self.firmware)
            self.assertEqual(snapshot.read_bytes(), b"\x01\x07\xfe")
            stub = Path(loader.StubFlasher.STUB_DIR)
            self.assertEqual(stub.parent, snapshot.parent)
            self.assertEqual((stub / "2" / "esp32.json").read_text(encoding="utf-8"), "2")
            raise SystemExit(13)

        module._main = write
        with (
            patch.dict(os.environ, {"ESPTOOL_BAUD": "123"}),
            patch.dict(sys.modules, {"esptool": module, "esptool.loader": loader}),
            patch.object(swb_esptool.resources, "files", return_value=packaged.parent.parent),
            self.assertRaises(SystemExit) as exit_code,
        ):
            swb_esptool.main(self.arguments)
        self.assertEqual(exit_code.exception.code, 13)
        self.assertEqual(loader.StubFlasher.STUB_DIR, "upstream")
        self.assertEqual(list(self.directory.glob("esptool-*")), [])

    def test_accepts_the_host_staged_firmware_name(self):
        source = self.directory / "firmware.bin"
        original = b"\x01\x07\xfe"
        source.write_bytes(original)
        arguments = [*self.arguments[:-1], "firmware.bin"]

        def write(forwarded, directory, *, write_flash):
            self.assertTrue(write_flash)
            self.assertEqual(forwarded[:-1], arguments[:-1])
            snapshot = Path(forwarded[-1])
            self.assertEqual(snapshot, directory / "firmware.bin")
            self.assertEqual(snapshot.read_bytes(), original)

        with patch.object(swb_esptool, "_delegate", side_effect=write) as delegate:
            self.assertEqual(swb_esptool.main(arguments), 0)
            delegate.assert_called_once()
        self.assertEqual(source.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
