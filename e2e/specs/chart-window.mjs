import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { $, browser } from "@wdio/globals";
import { button, click, showPluginDetails } from "./reference-plugin.mjs";

export function chartWindow(logFile, title) {
  const source = () => readFileSync(logFile, "utf8");

  async function waitForMatch(find, timeoutMsg) {
    let match;
    await browser.waitUntil(() => Boolean((match = find(source()))), {
      timeoutMsg,
    });
    return match;
  }

  async function openChart(previous, count) {
    await showPluginDetails(title);
    if (count !== undefined) {
      const field = $('[role="dialog"] input[id$="-count"]');
      await field.waitForEnabled();
      await field.setValue(String(count));
      assert.equal(await field.getValue(), String(count));
    }
    await click(button("Open plugin"));
    const [, view] = await waitForMatch(
      (log) =>
        Array.from(
          log.matchAll(/e2e_chart_window view=(node-view-[\w-]+) event=shown/g),
        ).find(([, id]) => id !== previous),
      "The isolated native chart window was not shown",
    );
    await button("Open plugin").waitForEnabled();
    return view;
  }

  async function acceptedSamples(view, until) {
    return waitForMatch(
      (log) => {
        const pages = Array.from(
          log.matchAll(
            /e2e_chart view=(node-view-[\w-]+) operation=([\w-]+) position=(\d+) values=(\[[^\n]*\])/g,
          ),
        ).filter(([, id]) => id === view);
        if (
          !pages.length ||
          (until !== undefined && Number(pages.at(-1)[3]) !== until)
        )
          return undefined;
        const operation = pages[0][2];
        assert.ok(pages.every(([, , id]) => id === operation));
        return {
          operation,
          values: pages.flatMap(([, , , , values]) => JSON.parse(values)),
        };
      },
      `The packaged chart did not acknowledge ${until ?? "any"} samples`,
    );
  }

  return { source, waitForMatch, openChart, acceptedSamples };
}
