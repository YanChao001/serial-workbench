function verify_viz13_mdf4
% Read the original system-save export and the Host/MCP parity artifact.
native = getenv("SWB_VIZ13_MATLAB_NATIVE");
parity = getenv("SWB_VIZ13_MATLAB_PARITY");
output = getenv("SWB_VIZ13_MATLAB_RECEIPT");
assert(isfile(native) && isfile(parity), "Missing VIZ-13 MDF4 inputs");
assert(strlength(output) > 0 && ~isfile(output), "Use a new MATLAB receipt path");

elapsed = uint64([0; 33333333; 900000007]);
workbench = readMdf4(native, elapsed);
assert(isequal(workbench.primary_voltage, [1.5; 5; 127.5]), "Wrong replay voltages");
sequence = uint64([1; 2; 3]);
assert(isequal(workbench.frame_index, sequence), "Wrong frame indices");
assert(isequal(workbench.event_start, sequence) && ...
    isequal(workbench.event_end, sequence + uint64(1)), "Wrong half-open event ranges");
assert(isequal(workbench.byte_start, uint64([0; 2; 4])) && ...
    isequal(workbench.byte_end, uint64([2; 4; 6])), "Wrong byte ranges");
assert(isequal(workbench.first_record, sequence) && ...
    isequal(workbench.last_record, sequence), "Wrong capture ordinals");

sameSource = readMdf4(parity, elapsed);
assert(isequaln(sameSource.primary_voltage, [-1.25; NaN; 3.5]), "Lost validity or values");
large = bitshift(uint64(1), 53);
unsigned = [large + uint64(1); large + uint64(3); intmax("uint64")];
signed = [intmin("int64"); int64(-7); intmax("int64")];
assert(isequal(sameSource.byte_start, unsigned), "Unsigned 64-bit precision changed");
assert(isequal(sameSource.raw_count, signed), "Signed 64-bit precision changed");

toolboxes = ver;
toolbox = toolboxes(strcmp({toolboxes.Name}, "Vehicle Network Toolbox"));
assert(isscalar(toolbox), "Vehicle Network Toolbox is unavailable");
result = struct("matlab", string(version), "release", string(version("-release")), ...
    "vehicleNetworkToolbox", string(toolbox.Version), "format", "4.10", ...
    "native", struct("samples", height(workbench), "elapsedNs", string(workbench.elapsed_ns), ...
        "voltage", workbench.primary_voltage, "firstRecord", string(workbench.first_record)), ...
    "parity", struct("samples", height(sameSource), "unsigned", string(sameSource.byte_start), ...
        "signed", string(sameSource.raw_count), "invalidSecondVoltage", ismissing(sameSource.primary_voltage(2))));
writelines(string(jsonencode(result)), output);
fprintf("MATLAB %s read both MDF 4.10 artifacts.\n", version("-release"));
end

function samples = readMdf4(file, elapsed)
info = mdfInfo(file);
assert(info.Version == "4.10" && info.ChannelGroupCount == 1, "Wrong MDF version or channel group count");
groups = mdfRead(file, ReadRaw=true, ValidityRule="replace");
assert(iscell(groups) && numel(groups) == 1 && istimetable(groups{1}), "Expected one measurement timetable");
samples = groups{1};
assert(height(samples) == numel(elapsed), "Wrong number of measurement rows");
assert(isequal(samples.elapsed_ns, elapsed), "Exact nanosecond channel changed");
assert(all(abs(seconds(samples.Properties.RowTimes) - double(elapsed) / 1e9) < 5e-12), ...
    "Time channel differs from the source");
end
