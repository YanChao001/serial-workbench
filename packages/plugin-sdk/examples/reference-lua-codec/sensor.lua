-- Bench sensor v1: signed hundredths of a degree Celsius, unsigned millivolts.
local function checksum(data)
  local sum = 0
  for i = 1, 6 do sum = sum ~ data:byte(i) end
  return sum
end

function encode(csv)
  assert(#csv <= 12)
  local t, v = csv:match("^(-?%d+),(%d+)$")
  t, v = tonumber(t), tonumber(v)
  assert(t and v and t >= -32768 and t <= 32767 and v <= 65535)
  assert(csv == string.format("%d,%d", t, v))
  local data = string.pack("<BBi2I2", 0xa5, 1, t, v)
  return data .. string.char(checksum(data))
end

function decode(frame)
  assert(#frame == 7 and checksum(frame) == frame:byte(7))
  local header, version, t, v = string.unpack("<BBi2I2", frame)
  assert(header == 0xa5 and version == 1)
  return string.format("%d,%d", t, v)
end
