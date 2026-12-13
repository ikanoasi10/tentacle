export function iconHtml(inner: string, size: number, strokeWidth = 1.7): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

export function strokeIcon(d: string, size: number, strokeWidth = 1.8): SVGElement {
  const wrap = document.createElement("span");
  wrap.innerHTML = iconHtml(`<path d="${d}"/>`, size, strokeWidth);
  return wrap.firstElementChild as SVGElement;
}
