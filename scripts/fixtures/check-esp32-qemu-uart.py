"""Check the ESP32 UART TX_DONE latch without starting guest execution."""

import subprocess
import sys
from pathlib import Path


def command(process, request):
    process.stdin.write(request + "\n")
    process.stdin.flush()
    response = process.stdout.readline().strip()
    if response != "OK" and not response.startswith("OK "):
        raise RuntimeError(f"QEMU qtest rejected {request!r}: {response!r}")
    return response.removeprefix("OK").strip()


def check_tx_done(process, expected):
    status = int(command(process, "readl 0x3ff40004"), 16)
    if bool(status & 0x4000) != expected:
        raise AssertionError(f"expected TX_DONE={expected}, UART_INT_RAW={status:#x}")


binary = Path(sys.argv[1]).resolve(strict=True)
with subprocess.Popen(
    [
        str(binary),
        "-machine", "esp32",
        "-S",
        "-display", "none",
        "-monitor", "none",
        "-nic", "none",
        "-serial", "null",
        "-qtest", "stdio",
        "-qtest-log", "/dev/null",
    ],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    text=True,
) as qemu:
    try:
        command(qemu, "writel 0x3ff40000 0x41")
        check_tx_done(qemu, True)
        command(qemu, "writel 0x3ff40010 0x4000")
        check_tx_done(qemu, False)
        command(qemu, "writel 0x3ff4000c 0")
        check_tx_done(qemu, False)
        command(qemu, "writel 0x3ff40000 0x42")
        check_tx_done(qemu, True)
    finally:
        qemu.terminate()
        try:
            qemu.wait(timeout=5)
        except subprocess.TimeoutExpired:
            qemu.kill()
            qemu.wait()

print("ESP32 UART TX_DONE latches on transmission and stays clear until new data")
