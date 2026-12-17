# Bench sensor v1: signed hundredths of a degree Celsius, unsigned millivolts.
import struct


def checksum(data):
    value = 0
    for byte in data[:6]:
        value ^= byte
    return value


def encode(csv):
    if len(csv) > 12:
        raise ValueError("expected temperature,millivolts")
    t, v = (int(field) for field in csv.split(b","))
    if not (-32768 <= t <= 32767 and 0 <= v <= 65535):
        raise ValueError("out of range")
    if csv != ("%d,%d" % (t, v)).encode():
        raise ValueError("expected canonical integers")
    data = struct.pack("<BBhH", 0xa5, 1, t, v)
    return data + bytes([checksum(data)])


def decode(frame):
    if len(frame) != 7 or checksum(frame) != frame[6]:
        raise ValueError("invalid frame")
    header, version, t, v = struct.unpack("<BBhH", frame[:6])
    if header != 0xa5 or version != 1:
        raise ValueError("unknown sensor version")
    return ("%d,%d" % (t, v)).encode()
