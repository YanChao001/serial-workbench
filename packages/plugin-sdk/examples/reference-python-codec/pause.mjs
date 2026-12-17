// Loaded only by the offline debugger. The codec still runs in the fixed WASM VM.
import { parentPort, workerData } from "node:worker_threads";

export function attach(mp) {
  const { breakpoints, control, commands } = workerData;
  mp.globals.set("_swb_pause", (text) => {
    Atomics.store(control, 0, 0);
    parentPort.postMessage({ event: "paused", frames: JSON.parse(text) });
    Atomics.wait(control, 0, 0);
    return commands[Atomics.load(control, 0) - 1];
  });
  mp.runPython(`
import json as _swb_json
_swb_stack = []
_swb_depth = -1
_swb_points = set(${JSON.stringify(breakpoints)})

def _swb_trace(name):
    def decorate(fn):
        def _swb_call(*args, **kwargs):
            _swb_stack.append([name, 0, {}])
            try:
                return fn(*args, **kwargs)
            finally:
                _swb_stack.pop()
        return _swb_call
    return decorate

def _swb_preview(values):
    entries = []
    for name, value in values.items():
        kind = type(value)
        item = {"name": name, "type": kind.__name__}
        if kind is bytes or kind is bytearray:
            item["hex"] = bytes(value[:64]).hex()
            item["byteLength"] = len(value)
        elif kind is str:
            item["value"] = value[:128]
        elif kind is int:
            if -9007199254740991 <= value <= 9007199254740991:
                item["value"] = value
        elif kind is bool or value is None:
            item["value"] = value
        elif kind is float:
            item["value"] = str(value)
        entries.append(item)
        if len(entries) == 24:
            break
    return entries

def _swb_line(line, values):
    global _swb_depth
    depth = len(_swb_stack)
    frame = _swb_stack[-1]
    frame[1] = line
    frame[2] = values
    if line not in _swb_points and depth > _swb_depth:
        return
    frames = [{"name": n, "line": l, "locals": _swb_preview(v)}
              for n,l,v in reversed(_swb_stack[-24:])]
    command = _swb_pause(_swb_json.dumps(frames))
    _swb_depth = {"step": depth + 1, "next": depth, "out": depth - 1}.get(command, -1)
`);
}
