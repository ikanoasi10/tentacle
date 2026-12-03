export function installJsdomStubs() {
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = function () {};
  Element.prototype.checkVisibility = () => true;
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
  document.elementsFromPoint = () => [];
  if (typeof globalThis.ResizeObserver !== "function") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  const style = document.createElement("style");
  style.textContent = "[popover] { display: block !important }";
  document.head.append(style);
  const origAttach = HTMLElement.prototype.attachInternals;
  HTMLElement.prototype.attachInternals = function () {
    const internals = origAttach.call(this) as unknown as Record<string, unknown>;
    if (typeof internals.setFormValue !== "function") internals.setFormValue = () => {};
    if (typeof internals.setValidity !== "function") internals.setValidity = () => {};
    if (typeof internals.checkValidity !== "function") internals.checkValidity = () => true;
    if (typeof internals.reportValidity !== "function") internals.reportValidity = () => true;
    if (!internals.states) internals.states = new Set();
    return internals as ElementInternals;
  };
}
