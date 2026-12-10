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
    for register, address in (("UART_INT_RAW", 0x3FF40004), ("UART_INT_ST", 0x3FF40008)):
        status = int(command(process, f"readl {address:#x}"), 16)
        if bool(status & 0x4000) != expected:
            raise AssertionError(f"expected TX_DONE={expected}, {register}={status:#x}")


binary = Path(sys.argv[1]).resolve(strict=True)
with subprocess.Popen(
    [
        str(binary),
        "-machine", "esp32",
        "-accel", "qtest",
        "-display", "none",
        "-monitor", "none",
        "-nic", "none",
        "-chardev", "ringbuf,id=uart0",
        "-serial", "chardev:uart0",
        "-qtest", "stdio",
        "-qtest-log", "/dev/null",
    ],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    text=True,
) as qemu:
    try:
        command(qemu, "writel 0x3ff4000c 0x4000")
        command(qemu, "writel 0x3ff40000 0x41")
        check_tx_done(qemu, True)
        command(qemu, "writel 0x3ff40010 0x4000")
        check_tx_done(qemu, False)
        command(qemu, "writel 0x3ff4000c 0x4000")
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
