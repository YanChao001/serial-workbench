export async function startFrameProbe(
  page,
  { captureScriptSources = false, sampleCallbacks = true } = {},
) {
  await page.evaluate(
    ({ captureScriptSources, sampleCallbacks }) => {
      const started = performance.now();
      const callbacks = [];
      const longFrames = [];
      let handle;
      function frame(time) {
        callbacks.push(time - started);
        handle = requestAnimationFrame(frame);
      }
      function collect(entries) {
        for (const entry of entries) {
          if (entry.startTime < started) continue;
          longFrames.push({
            startMs: entry.startTime - started,
            durationMs: entry.duration,
            blockingMs: entry.blockingDuration,
            renderStartMs: entry.renderStart
              ? entry.renderStart - started
              : undefined,
            styleAndLayoutStartMs: entry.styleAndLayoutStart
              ? entry.styleAndLayoutStart - started
              : undefined,
            scripts: entry.scripts.map((script) => ({
              invoker: script.invoker,
              startMs: script.startTime - started,
              durationMs: script.duration,
              forcedStyleAndLayoutMs: script.forcedStyleAndLayoutDuration,
              ...(captureScriptSources
                ? {
                    source: script.sourceURL?.split(/[?#]/, 1)[0],
                    sourceFunction: script.sourceFunctionName,
                    sourcePosition: script.sourceCharPosition,
                  }
                : {}),
            })),
          });
        }
      }
      const observer = PerformanceObserver.supportedEntryTypes.includes(
        "long-animation-frame",
      )
        ? new PerformanceObserver((list) => collect(list.getEntries()))
        : undefined;
      observer?.observe({ type: "long-animation-frame" });
      if (sampleCallbacks) handle = requestAnimationFrame(frame);
      window.finishWorkbenchFrameProbe = () => {
        if (handle !== undefined) cancelAnimationFrame(handle);
        if (observer) {
          collect(observer.takeRecords());
          observer.disconnect();
        }
        delete window.finishWorkbenchFrameProbe;
        return {
          startedAtUnixMs: performance.timeOrigin + started,
          pageStartMs: started,
          elapsedMs: performance.now() - started,
          callbacks,
          longFrames: observer ? longFrames : null,
        };
      };
    },
    { captureScriptSources, sampleCallbacks },
  );
}
