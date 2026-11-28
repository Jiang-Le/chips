from pathlib import Path
import math
import struct
import zlib

SIZE = 1024
pixels = bytearray()

for y in range(SIZE):
    row = bytearray()
    for x in range(SIZE):
        edge = min(x, y, SIZE - 1 - x, SIZE - 1 - y)
        corner_x = max(0, 128 - x, x - (SIZE - 129))
        corner_y = max(0, 128 - y, y - (SIZE - 129))
        outside_corner = math.hypot(corner_x, corner_y) > 128
        if outside_corner:
            row.extend((0, 0, 0, 0))
            continue

        glow = max(0.0, 1.0 - math.hypot(x - 440, y - 440) / 720)
        base = (17 + int(glow * 11), 22 + int(glow * 13), 31 + int(glow * 18), 255)
        distance = math.hypot(x - 500, y - 512)
        angle = math.atan2(y - 512, x - 500)
        in_ring = 238 < distance < 346
        in_opening = abs(angle) < 0.64
        if in_ring and not in_opening:
            light = max(0.0, min(1.0, (820 - y + x * 0.08) / 680))
            color = (234 + int(18 * light), 162 + int(35 * light), 55 + int(22 * light), 255)
        elif edge < 2:
            color = (56, 65, 82, 255)
        else:
            color = base
        row.extend(color)
    pixels.extend(b"\x00" + row)

def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

png = b"\x89PNG\r\n\x1a\n"
png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(bytes(pixels), 9))
png += chunk(b"IEND", b"")

output = Path(__file__).resolve().parent.parent / "icon-source.png"
output.write_bytes(png)
print(output)
