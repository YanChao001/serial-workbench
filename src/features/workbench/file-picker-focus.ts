/** 系统选择器返回后，等 WebView 更新控件和焦点。保留用户已选中的其他控件。 */
export function restorePickerFocus(button: HTMLButtonElement) {
  const document = button.ownerDocument;
  requestAnimationFrame(() => {
    if (!button.isConnected || button.matches(":disabled")) return;
    const active = document.activeElement;
    if (
      active === document.body ||
      active === button.closest('[role="dialog"]')
    ) {
      button.focus({ preventScroll: true });
    }
  });
}
