import { setTimeout as delay } from "node:timers/promises";

// Keep the wire responses independent of the exported samples and matcher.
process.stderr.write("ready\n");
for await (const chunk of process.stdin) {
  for (const probe of chunk) {
    switch (probe) {
      case 1:
        process.stdout.write(Buffer.from([0x54, 0xaa]));
        break;
      case 2:
        process.stdout.write(Buffer.from([0x55, 0x55]));
        break;
      case 3:
        break;
      case 4: {
        const due = performance.now() + 800;
        while (performance.now() < due)
          await delay(Math.ceil(due - performance.now()));
        process.stdout.write(Buffer.from([0x55, 0xaa]));
        break;
      }
      case 5:
        process.stdout.write(Buffer.from([0x55, 0xaa, 0x55, 0xaa]));
        break;
      case 0:
        process.stdout.write(Buffer.from([0x55, 0xaa]));
        break;
      default:
        throw new Error(`Unknown response probe ${probe}`);
    }
  }
}
