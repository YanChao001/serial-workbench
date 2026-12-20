/** 每次试听或采样独占自己的音频资源。实时报警不补播历史事件。 */
export function createAlarmTone(unavailable: () => void) {
  const context = new AudioContext();
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    void context.close().catch(() => {});
  }
  function fail() {
    if (closed) return;
    close();
    unavailable();
  }
  const ready =
    context.state === "suspended"
      ? context.resume().catch(fail)
      : Promise.resolve();
  function play(ended?: () => void) {
    if (closed) return;
    if (context.state !== "running") {
      fail();
      return;
    }
    try {
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      const now = context.currentTime;
      oscillator.frequency.value = 880;
      volume.gain.setValueAtTime(0, now);
      volume.gain.linearRampToValueAtTime(0.08, now + 0.01);
      volume.gain.linearRampToValueAtTime(0, now + 0.16);
      oscillator.connect(volume);
      volume.connect(context.destination);
      if (ended) oscillator.onended = ended;
      oscillator.start(now);
      oscillator.stop(now + 0.16);
    } catch {
      fail();
    }
  }
  return {
    close,
    play,
    preview(ended: () => void) {
      // 仅显式试听等待音频设备就绪，关闭后晚到的许可不能发声。
      void ready.then(() => {
        if (!closed && !document.hidden) play(ended);
      });
    },
  };
}
