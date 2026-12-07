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
  span.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 2.7s6.5 7.1 6.5 11.4a6.5 6.5 0 1 1-13 0C5.5 9.8 12 2.7 12 2.7z"/></svg>`;
  return span;
}

export function createMentionSpan(label: string): HTMLElement {
  const span = document.createElement("span");
  span.className = "mention";
  span.textContent = label;
  return span;
}

export function ensureAvatarImage(av: HTMLElement): HTMLImageElement {
  let img = av.querySelector("img");
  if (!img) {
    img = document.createElement("img");
    img.alt = "";
    av.prepend(img);
  }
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
