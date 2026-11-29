type Channel = { name: string; bit: number };

export function measuredCaptureInputs(
  samples: Uint8Array,
  channels: readonly Channel[],
  rate: number,
) {
  const ticksPerSample = 10_000_000 / rate;
  const vcd = [
    "$timescale 100 ns $end",
    "$scope module capture $end",
    ...channels.map((lane, index) => `$var wire 1 ${index} ${lane.name} $end`),
    "$upscope $end",
    "$enddefinitions $end",
  ];
  const csv = [`Sample Number,${channels.map((lane) => lane.name).join(",")}`];
  let previous: number[] = [];
  for (const [sample, byte] of samples.entries()) {
    const levels = channels.map(({ bit }) => (byte >> bit) & 1);
    csv.push(`${sample},${levels.join(",")}`);
    const edges = levels.flatMap((level, index) =>
      previous[index] === level ? [] : [`${level}${index}`],
    );
    if (edges.length) vcd.push(`#${sample * ticksPerSample}`, ...edges);
    previous = levels;
  }
  vcd.push(`#${samples.length * ticksPerSample}`);
  return [
    {
      format: "vcd" as const,
      captureBase64: Buffer.from(vcd.join("\n")).toString("base64"),
      scale: ticksPerSample,
    },
    {
      format: "csv" as const,
      captureBase64: Buffer.from(csv.join("\n")).toString("base64"),
      sampleRateHz: String(rate),
      scale: 1,
    },
  ] as const;
}
