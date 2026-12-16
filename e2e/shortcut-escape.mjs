// WebDriver serializes this function into the test WebView. Observe only the
// fixed Escape probe, without collecting input values or unrelated keys.
export function observeShortcutEscape(search) {
  const route = { down: null, up: null };
  const events = new AbortController();
  const record = (event) => {
    if (
      event.key !== "Escape" &&
      event.code !== "Escape" &&
      event.keyCode !== 27
    )
      return;
    const phase = event.type === "keydown" ? "down" : "up";
    if (route[phase]) return;
    route[phase] = {
      trusted: event.isTrusted,
      keyMatched: event.key === "Escape",
      codeMatched: event.code === "Escape",
      search: event.target === search,
      focused: document.hasFocus() && document.activeElement === search,
      composing: event.isComposing,
      repeat: event.repeat,
      prevented: event.defaultPrevented,
    };
    // Sample after the dialog and input handlers have run.
    setTimeout(() => {
      route[phase].prevented = event.defaultPrevented;
    }, 0);
  };
  for (const type of ["keydown", "keyup"])
    window.addEventListener(type, record, {
      capture: true,
      signal: events.signal,
    });
  window.finishShortcutEscape = () => {
    events.abort();
    delete window.finishShortcutEscape;
    return {
      ...route,
      visible: document.visibilityState,
      focused: document.hasFocus(),
      searchFocused: document.activeElement === search,
      dialogOpen:
        !!search.closest('[role="dialog"][data-state="open"]') &&
        search.isConnected,
    };
  };
  return (
    document.hasFocus() &&
    document.activeElement === search &&
    search.isConnected
  );
}
