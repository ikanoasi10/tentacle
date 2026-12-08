export function relayCountText(n: number): string {
  return `found on ${n} ${n === 1 ? "relay" : "relays"}`;
}

export interface CardView {
  el: HTMLElement;
  body: HTMLElement;
  name: HTMLElement;
  npub: HTMLElement;
  time: HTMLElement;
}

export function createCardElement(footerText: string): CardView {
  const el = document.createElement("article");
  el.className = "card";
  el.innerHTML = `
    <div class="inner">
    <header>
      <ui-avatar class="avatar"><ui-avatar-fallback><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7v1H4z"/></svg></ui-avatar-fallback></ui-avatar>
      <span style="min-width:0">
        <div class="name"></div>
        <div class="npub"></div>
      </span>
    </header>
    <div class="body"></div>
    <footer><span>${footerText}</span><span class="time"></span></footer>
    </div>`;
  return {
    el,
    body: el.querySelector(".body") as HTMLElement,
    name: el.querySelector(".name") as HTMLElement,
    npub: el.querySelector(".npub") as HTMLElement,
    time: el.querySelector(".time") as HTMLElement,
  };
}

export function createSplatIcon(): HTMLElement {
  const span = document.createElement("span");
  span.className = "splaticon";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="12" cy="12" r="5.2"/><circle cx="7.8" cy="8.6" r="3"/><circle cx="16.2" cy="9" r="3.1"/><circle cx="8.8" cy="15.8" r="3.2"/><circle cx="15.4" cy="15.2" r="2.7"/><circle cx="19.8" cy="5.2" r="1.2"/><circle cx="4.4" cy="19.6" r="1"/><circle cx="20.6" cy="17.8" r="0.9"/></svg>`;
  return span;
}

export function createQuoteBadge(label: string): HTMLElement {
  const span = document.createElement("span");
  span.className = "quotebadge";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><rect x="3" y="4" width="3.5" height="16" rx="1.75"/><rect x="9.5" y="6" width="11" height="2.6" rx="1.3"/><rect x="9.5" y="10.7" width="8" height="2.6" rx="1.3"/><rect x="9.5" y="15.4" width="11" height="2.6" rx="1.3"/></svg>`;
  span.appendChild(document.createTextNode(label));
  return span;
}

export function createMentionSpan(label: string): HTMLElement {
  const span = document.createElement("span");
  span.className = "mention";
  span.textContent = label;
  return span;
}

export function ensureAvatarImage(av: HTMLElement): HTMLImageElement {
  const existing = av.querySelector("img");
  if (existing) return existing;
  const img = document.createElement("img");
  img.alt = "";
  av.prepend(img);
  return img;
}

export function createPacket(weak = false): HTMLElement {
  const packet = document.createElement("div");
  packet.className = weak ? "packet weak" : "packet";
  return packet;
}

export function createEdgePath(
  d: string,
  cardId: string,
  relay: string,
  weak = false,
  dotted = false,
): SVGPathElement {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  path.dataset.card = cardId;
  path.dataset.relay = relay;
  if (weak) path.classList.add("weak");
  if (dotted) path.classList.add("dotted");
  return path;
}
