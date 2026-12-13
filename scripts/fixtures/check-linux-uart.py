#!/usr/bin/env python3
"""在隔离的 Linux 客体中核对 UART 接收积压产生的 XOFF 和 XON。"""

import socket
import subprocess
import sys
import time
from pathlib import Path


def expect(peer, expected):
    actual = b""
    while len(actual) < len(expected):
        block = peer.recv(len(expected) - len(actual))
        if not block:
            break
        actual += block
    if actual != expected:
        raise RuntimeError(f"expected {expected!r} from ttyS1, got {actual!r}")


def exercise(peer, console):
    # 前 3968 字节不足以触发流控。最后一批跨过阈值，此后先等 XOFF。
    expect(peer, b"READY")
    peer.settimeout(12)
    for _ in range(125):
        peer.sendall(b"A" * 32)
        time.sleep(0.005)
    expect(peer, b"\x13")
    # 用独立的 ttyS0 放行读取，不能往已暂停的 ttyS1 中注入控制命令。
    console.write(b"drain\n")
    console.flush()
    expect(peer, b"\x11")
    peer.sendall(b"OK")


def run(directory):
    endpoint = directory / "uart.sock"
    log = directory / "console.log"
    command = [
        "qemu-system-x86_64", "-machine", "pc,accel=tcg", "-cpu", "max",
        "-m", "768M", "-display", "none", "-monitor", "none", "-nic", "none",
        "-no-reboot", "-kernel", str(directory / "kernel"),
        "-initrd", str(directory / "initramfs"),
        "-append", "console=ttyS0,115200 quiet panic=1 rdinit=/init swb.uart_test=1",
        "-serial", "stdio", "-serial", f"unix:{endpoint}",
    ]
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener, log.open("wb") as output:
        listener.bind(str(endpoint))
        listener.listen(1)
        listener.settimeout(15)
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=output) as guest:
            try:
                peer, _ = listener.accept()
                with peer:
                    peer.settimeout(70)
                    exercise(peer, guest.stdin)
                status = guest.wait(timeout=20)
                report = log.read_bytes()
                if (status != 0 or b"1 passed; 0 failed" not in report
                        or b"swb_uart_rx_bytes=4000 tail=OK" not in report):
                    raise RuntimeError("the guest did not confirm complete RX and close")
            finally:
                if guest.poll() is None:
                    guest.kill()
                    guest.wait()
                print(log.read_text(errors="replace")[-4096:])
    print("Linux 16550A: XOFF=13 before read, XON=11 after drain, 4000 bytes + OK verified")


if __name__ == "__main__":
    run(Path(sys.argv[1]))
