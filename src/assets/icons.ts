export const BOMB_PATH =
  "M9.5 22a7 7 0 1 0 0-14 7 7 0 0 0 0 14z " +
  "M12.8 9.8 15 7.6M13.5 11.8l2.6-1.2-1.2-2.6-2.6 1.2 " +
  "M15.6 8c.2-.8.7-1.4 1.4-1.8 " +
  "M19.5 1.5 20.3 4l2.5-.8-1.6 2.1 2.3 1.2-2.6.6.8 2.5-2.2-1.5-1.5 2.2-.6-2.6-2.6.6 1.6-2.1-2.3-1.2 2.6-.6-.8-2.5 2.2 1.5z";

export const BURST_PATH =
  "M2.5 20 1.5 11l5.5 2L9.5 4l3 6 4.5-5 .8 7 5.2-.5L21 20 M8 20l-.5-3.5 2.8.8L12 13.5l1.7 3.8 2.8-.8L16 20";

export const GLOBE_PATH =
  "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z";

export const PEOPLE_PATH =
  "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75";

export const DB_PATHS = `<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/><path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/>`;

export function iconHtml(inner: string, size: number, strokeWidth = 1.7): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

export function strokeIcon(d: string, size: number, strokeWidth = 1.8): SVGElement {
  const wrap = document.createElement("span");
  wrap.innerHTML = iconHtml(`<path d="${d}"/>`, size, strokeWidth);
  return wrap.firstElementChild as SVGElement;
}
