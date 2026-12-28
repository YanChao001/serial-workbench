/* global window */
// 仅在独立插件的子页面保护折叠标题，保留插件自己的事件和首次按键。
if (window !== window.top) {
  window.addEventListener("keydown", (event) => {
    if (
      event.target?.localName === "summary" &&
      (event.key === "Enter" || event.key === " ") &&
      (event.repeat || event.isComposing || event.keyCode === 229)
    )
      event.preventDefault();
  });
}
