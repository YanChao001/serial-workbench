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
  const channel = connect({
    onSession: (snapshot) => handlers.onSession(snapshot),
    onLocale: handlers.onLocale?.bind(handlers),
    onError(error) {
      if (closed) return;
      stopViewReading(view);
      handlers.onError(error);
    },
  });
  const view: ReadOnlyView = {
    get locale() {
      return channel.locale;
    },
    dark: channel.dark,
    close() {
      closed = true;
      channel.close();
    },
  };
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
