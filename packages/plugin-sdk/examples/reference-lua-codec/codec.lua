-- Example wire format: AA followed by the unmodified payload.
function encode(bytes)
  return string.char(0xaa) .. bytes
end

function decode(frame)
  assert(frame:byte(1) == 0xaa, "missing frame header")
  return frame:sub(2)
end
