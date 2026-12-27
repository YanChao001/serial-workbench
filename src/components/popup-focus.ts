// 浮层卸载后才触发归焦。先处理调用方的目标，再判断焦点有没有留给默认触发器。
export function preserveMovedFocus(onClose?: (event: Event) => void) {
  return (event: Event) => {
    onClose?.(event);
    const { activeElement, body } = document;
    if (activeElement && activeElement !== body) event.preventDefault();
  };
}
