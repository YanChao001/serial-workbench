import {
  connectDerivedView as openDerived,
  connectReadOnlyView as openRaw,
  stopViewReading,
  type ReadOnlyView,
  type ViewHandlers,
} from "./web-channel";

export {
  stopViewReading,
  type ReadOnlyView,
  type ViewLocale,
} from "./web-channel";

// 0.1.3 随包图表直接使用原消息通道。新视图在交给插件报告异常前释放壳的读取器。
function openView(
  handlers: ViewHandlers,
  connect: (callbacks: ViewHandlers) => ReadOnlyView,
): ReadOnlyView {
  let closed = false;
  function fail(error: unknown) {
    if (closed) return;
    stopViewReading(view);
    handlers.onError(
      error instanceof Error ? error : new Error("Plugin view callback failed"),
    );
  }
  // 快照和语言通知不参与批次确认，但异步回调失败同样要释放读取器。
  function observe<T>(handler: (value: T) => unknown) {
    return (value: T) => {
      const result = handler.call(handlers, value);
      if (result !== undefined) void Promise.resolve(result).catch(fail);
    };
  }
  const channel = connect({
    onSession: observe(handlers.onSession),
    onLocale: handlers.onLocale && observe(handlers.onLocale),
    onError: fail,
  });
  const view: ReadOnlyView = {
    get locale() {
      return channel.locale;
    },
    dark: channel.dark,
    close() {
      closed = true;
      window.removeEventListener("pagehide", view.close);
      channel.close();
    },
  };
  window.addEventListener("pagehide", view.close, { once: true });
  return view;
}

export function connectReadOnlyView(
  handlers: Parameters<typeof openRaw>[0],
): ReadOnlyView {
  return openView(handlers, (callbacks) =>
    openRaw({
      ...callbacks,
      onBatch: (batch) => handlers.onBatch(batch),
    }),
  );
}

export function connectDerivedView(
  handlers: Parameters<typeof openDerived>[0],
): ReadOnlyView {
  return openView(handlers, (callbacks) =>
    openDerived({
      ...callbacks,
      onPage: (page, gap) => handlers.onPage(page, gap),
    }),
  );
}
