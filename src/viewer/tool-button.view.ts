export function createToolButton(
  className: string,
  label: string,
  icon: Node,
): { wrap: HTMLElement; btn: HTMLButtonElement } {
  const btn = document.createElement("button");
  btn.className = `toolbtn ${className}`;
  btn.setAttribute("aria-label", label);
  btn.appendChild(icon);
  const wrap = document.createElement("ui-button");
  wrap.appendChild(btn);
  return { wrap, btn };
}
