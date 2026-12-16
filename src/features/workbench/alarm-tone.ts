/** 由开始采样或用户开启提示音的操作创建。每次采样结束释放，不补播历史事件。 */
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
  if (context.state === "suspended") void context.resume().catch(fail);
  return {
    close,
    play() {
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
        oscillator.start(now);
        oscillator.stop(now + 0.16);
      } catch {
        fail();
      }
    },
  };
}
