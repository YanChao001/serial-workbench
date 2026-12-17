# Example wire format: AA followed by the unmodified payload.
def encode(payload):
    return b"\xaa" + payload


def decode(frame):
    if not frame or frame[0] != 0xaa:
        raise ValueError("missing frame header")
    return frame[1:]
