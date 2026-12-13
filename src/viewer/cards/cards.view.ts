import { avatarIcon, keyIcon, quoteIcon, splatIcon } from "../../assets/icons";

export function relayCountText(n: number): string {
  return `found on ${n} ${n === 1 ? "relay" : "relays"}`;
}

export interface CardView {
  el: HTMLElement;
  body: HTMLElement;
  name: HTMLElement;
  npub: HTMLElement;
  npubKey: HTMLElement;
  time: HTMLElement;
}

export function createCardElement(footerText: string): CardView {
  const el = document.createElement("article");
  el.className = "card";
  el.innerHTML = `
    <div class="inner">
    <header>
      <ui-avatar class="avatar"><ui-avatar-fallback>${avatarIcon}</ui-avatar-fallback></ui-avatar>
      <span style="min-width:0">
        <div class="name"></div>
        <div class="npub"><span class="npubkey">${keyIcon.replace('width="17" height="17"', 'width="11" height="11"')}</span><span class="npubtext"></span></div>
      </span>
    </header>
    <div class="body"></div>
    <footer><span>${footerText}</span><span class="time"></span></footer>
    </div>`;
  return {
    el,
    body: el.querySelector(".body") as HTMLElement,
    name: el.querySelector(".name") as HTMLElement,
    npub: el.querySelector(".npubtext") as HTMLElement,
    npubKey: el.querySelector(".npubkey") as HTMLElement,
    time: el.querySelector(".time") as HTMLElement,
  };
}

export function createSplatIcon(): HTMLElement {
  const span = document.createElement("span");
  span.className = "splaticon";
  span.innerHTML = splatIcon;
  return span;
}

export function createQuoteBadge(label: string): HTMLElement {
  const span = document.createElement("span");
  span.className = "quotebadge";
  span.innerHTML = quoteIcon;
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
