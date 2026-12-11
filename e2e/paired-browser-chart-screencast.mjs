import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const maxBufferedCharacters = 32 * 1024 * 1024;
const maxBufferedFrames = 720;

export async function startChartScreencast(page, plot, viewport) {
  const geometry = await plot.evaluateHandle((element) => {
    function measure() {
      const { x, y, width, height } = element.getBoundingClientRect();
      return {
        x,
        y,
        width,
        height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        scale: window.visualViewport?.scale ?? 1,
      };
    }
    const initial = measure();
    let changed;
    function verify() {
      if (!element.isConnected) {
        changed ??= "plot detached";
        return;
      }
      const current = measure();
      const key = Object.keys(initial).find(
        (key) => current[key] !== initial[key],
      );
      if (key) changed ??= `${key} ${initial[key]} → ${current[key]}`;
    }

    // 用窄交集区域检查位移，避免逐帧读取几何。尺寸变化和祖先滚动也使裁切失效。
    const { x, y, width, height, viewportWidth, viewportHeight } = initial;
    const movement = new IntersectionObserver(
      (entries) => {
        verify();
        if (entries.some(({ intersectionRatio }) => intersectionRatio < 1))
          changed ??= "plot left its capture bounds";
      },
      {
        rootMargin: [
          -Math.floor(y),
          Math.ceil(x + width) - viewportWidth,
          Math.ceil(y + height) - viewportHeight,
          -Math.floor(x),
        ]
          .map((value) => value + "px")
          .join(" "),
        threshold: 1,
      },
    );
    const resize = new ResizeObserver(verify);
    movement.observe(element);
    for (let node = element; node; node = node.parentElement)
      resize.observe(node);
    function scroll(event) {
      if (event.target === document || event.target?.contains?.(element))
        changed ??= "plot ancestor scrolled";
    }
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", verify);
    return {
      initial,
      stop() {
        verify();
        if (
          movement
            .takeRecords()
            .some(({ intersectionRatio }) => intersectionRatio < 1)
        )
          changed ??= "plot left its capture bounds";
        movement.disconnect();
        resize.disconnect();
        window.removeEventListener("scroll", scroll, true);
        window.removeEventListener("resize", verify);
        return changed;
      },
    };
  });

  let cdp;
  let accepting = true;
  let failure;
  let bufferedCharacters = 0;
  const frames = [];
  let initial;
  let crop;
  function receive({ data, metadata, sessionId }) {
    // 解码与散列在采样结束后执行，避免占用取证期间的调度时间。
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch((error) => {
      if (accepting) failure ??= error;
    });
    if (!accepting || failure) return;

    if (
      metadata.deviceWidth !== viewport.width ||
      metadata.deviceHeight !== viewport.height ||
      metadata.pageScaleFactor !== initial.scale ||
      metadata.offsetTop !== 0 ||
      metadata.scrollOffsetX !== initial.scrollX ||
      metadata.scrollOffsetY !== initial.scrollY
    ) {
      failure = new Error(
        "Chart screencast viewport or scroll geometry changed",
      );
      return;
    }
    if (
      bufferedCharacters + data.length > maxBufferedCharacters ||
      frames.length >= maxBufferedFrames
    ) {
      failure = new Error("Chart screencast exceeded its capture buffer");
      return;
    }
    bufferedCharacters += data.length;
    frames.push({
      data,
      monotonicTimestamp: metadata.monotonicTimestamp,
      timestamp: metadata.timestamp,
    });
  }
  async function stopGeometry() {
    try {
      return await geometry.evaluate((probe) => probe.stop());
    } finally {
      await geometry.dispose();
    }
  }

  try {
    initial = await geometry.evaluate((probe) => probe.initial);
    const { x, y, width, height, viewportWidth, viewportHeight } = initial;
    assert.ok(
      viewportWidth === viewport.width &&
        viewportHeight === viewport.height &&
        width > 0 &&
        height > 0 &&
        x >= 0 &&
        y >= 0 &&
        x + width <= viewport.width &&
        y + height <= viewport.height,
      "Expected the whole chart plot inside the fixed screencast viewport",
    );
    crop = {
      left: x + width * 0.18,
      right: x + width * 0.72,
      top: y + height * 0.16,
      bottom: y + height * 0.84,
    };
    cdp = await page.context().newCDPSession(page);
    cdp.on("Page.screencastFrame", receive);
    await cdp.send("Page.startScreencast", {
      format: "png",
      maxWidth: Math.ceil(viewport.width / 2),
      maxHeight: Math.ceil(viewport.height / 2),
      everyNthFrame: 1,
    });
  } catch (error) {
    accepting = false;
    await Promise.allSettled([stopGeometry(), cdp?.detach()]);
    throw error;
  }

  return async () => {
    accepting = false;
    try {
      await cdp.send("Page.stopScreencast");
    } finally {
      cdp.off("Page.screencastFrame", receive);
      try {
        const changed = await stopGeometry();
        assert.ok(
          !changed,
          `Chart screencast plot moved or resized: ${changed}`,
        );
      } finally {
        await cdp.detach();
      }
    }
    if (failure) throw failure;
    assert.ok(frames.length > 1, "Expected multiple chart screencast frames");

    return async (browser) => {
      const clock = frames.every(({ monotonicTimestamp }) =>
        Number.isFinite(monotonicTimestamp),
      )
        ? "monotonicTimestamp"
        : "timestamp";
      assert.ok(
        frames.every((frame) => Number.isFinite(frame[clock])),
        "Expected a capture timestamp for every chart screencast frame",
      );
      frames.sort((left, right) => left[clock] - right[clock]);
      const decoder = await browser.newPage();
      try {
        const firstTimestamp = frames[0][clock];
        const output = [];
        for (const frame of frames) {
          const { data, width, height, imageWidth, imageHeight } =
            await decoder.evaluate(
              async ({ image, crop, viewport }) => {
                const png = Uint8Array.from(atob(image), (byte) =>
                  byte.charCodeAt(0),
                );
                const bitmap = await createImageBitmap(
                  new Blob([png], { type: "image/png" }),
                );
                try {
                  const sx = bitmap.width / viewport.width;
                  const sy = bitmap.height / viewport.height;
                  const left = Math.ceil(crop.left * sx);
                  const top = Math.ceil(crop.top * sy);
                  const width = Math.floor(crop.right * sx) - left;
                  const height = Math.floor(crop.bottom * sy) - top;
                  if (width <= 0 || height <= 0)
                    throw new Error("Chart screencast crop is empty");
                  const canvas = document.createElement("canvas");
                  canvas.width = width;
                  canvas.height = height;
                  const context = canvas.getContext("2d", {
                    willReadFrequently: true,
                  });
                  if (!context) throw new Error("Chart canvas is unavailable");
                  context.drawImage(
                    bitmap,
                    left,
                    top,
                    width,
                    height,
                    0,
                    0,
                    width,
                    height,
                  );
                  const rgba = context.getImageData(0, 0, width, height).data;
                  const bytes = [];
                  for (let start = 0; start < rgba.length; start += 8192) {
                    bytes.push(
                      String.fromCharCode(
                        ...rgba.subarray(start, start + 8192),
                      ),
                    );
                  }
                  return {
                    data: btoa(bytes.join("")),
                    width,
                    height,
                    imageWidth: bitmap.width,
                    imageHeight: bitmap.height,
                  };
                } finally {
                  bitmap.close();
                }
              },
              { image: frame.data, crop, viewport },
            );
          if (output.length) {
            const first = output[0];
            assert.ok(
              width === first.width &&
                height === first.height &&
                imageWidth === first.imageWidth &&
                imageHeight === first.imageHeight,
              "Chart screencast image size changed",
            );
          }
          output.push({
            timestampMs: (frame[clock] - firstTimestamp) * 1000,
            pixelSha256: createHash("sha256")
              .update(Buffer.from(data, "base64"))
              .digest("hex"),
            width,
            height,
            imageWidth,
            imageHeight,
          });
        }
        return {
          captureClock: clock,
          timestampKind: "Chromium screencast capture estimate",
          crop,
          frames: output,
        };
      } finally {
        frames.length = 0;
        await decoder.close();
      }
    };
  };
}
