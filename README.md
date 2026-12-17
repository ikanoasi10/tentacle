<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

Place one `<tentacle-viewer>` on a page. Apart from its About card (app information and licenses; press outside the viewer to close it) and dragging relay nodes, it is display-only: feed switching, relay settings, theme controls, login, and saving settings are the embedding page's job. Login is not required, and with no relays it displays nothing.

> **Never write a secret key (`nsec1...` or secret-key hex) in HTML, JavaScript, or attributes.** Tentacle only ever needs a public key.

```html
<script>
  document.addEventListener("tentacle-ready", (e) => console.log(e.detail.relays));
  document.addEventListener("tentacle-relay-status", (e) =>
    console.log(e.detail.url, e.detail.status),
  );
  document.addEventListener("tentacle-relay-move", (e) => console.log(e.detail.positions));
  document.addEventListener("tentacle-cards-change", (e) => console.log(e.detail.count));
</script>
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  id="viewer"
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
<script type="module">
  const viewer = document.querySelector("#viewer");
  // All attributes are optional; set them in markup or like this:
  viewer.setAttribute("pubkey", "npub1..."); // or 64-character lowercase hex / nprofile1...
  viewer.setAttribute("feed", "follow"); // public (default) | follow | buzz
  viewer.setAttribute("theme", "custom"); // light | dark | custom; omitted follows the system
  viewer.setAttribute("custom-theme", "#101418,#1b222b,#57a7ff"); // background, surface, accent
  viewer.setAttribute("lang", "en"); // ja | en; omitted: nearest lang, then browser, then Japanese
  viewer.toggleAttribute("data-saver", true); // present means on, whatever the value
  viewer.removeAttribute("feed"); // back to the default

  const status = viewer.relayStatus("wss://relay.example.com");
  await viewer.clearCache();
</script>
```

The script is self-contained, including its dependencies. There are no Tentacle properties to assign. Attributes may be present before the script loads, and changes after connection take effect immediately. An invalid `relays`, `feed`, `theme`, or `custom-theme` hides the viewer until it is corrected or removed.

- `relays` — `ws://` and scheme-less hosts are also accepted, and values are normalized and de-duplicated. A URL containing a comma cannot be specified. When omitted, removed, or set empty while connected, there are no relays.
- `pubkey` — relay hints in an `nprofile` are not used, and the viewer never reads `window.nostr`. When omitted or invalid, no public key is set.
- `feed` — `public` shows posts arriving from the relays, `follow` shows posts by the `pubkey` user and the users they follow, and `buzz` shows past posts ranked by reactions. **With `follow` but no valid `pubkey`, the public feed is shown instead while the attribute keeps the value `follow`, with nothing on screen announcing the switch.**
- `custom-theme` — colors are 6-digit hex, and the background is opaque. When omitted or empty, the built-in custom theme is used.
- `data-saver` — when present, images and reactions are omitted.
- `lang` — other language tags use English.

### Methods

- `relayStatus(url)` — returns `connecting`, `open`, `closed`, or `error`; an invalid URL, or a relay outside the current set, returns `"closed"`.
- `clearCache()` — deletes the cache, clears displayed cards, and cancels in-flight fetching, returning a promise that resolves when deletion finishes. Deletion is best-effort.

### Events

Attach listeners before connecting the element if you need the initial `tentacle-ready`.

- `tentacle-ready` — fired when the element connects and is displayed, with the current relay URLs in `detail.relays`.
- `tentacle-relay-status` — fired when a relay's connection status changes.
- `tentacle-relay-move` — fired when a relay node drag ends, with every current relay node position in `detail.positions` as `{ [url]: { x, y } }` (fractions of the stage).
- `tentacle-cards-change` — fired when the number of cards changes.

## Develop

```sh
mise install   # node, hk
vp dev         # dev server
vp build       # static build in dist/
npm run build:lib # library build in dist-lib/
mise run check # lint + format check
mise run test  # tests
```

## Napplet (Experimental)

Also published as a NIP-5D napplet (kind 35129, d is `tentacle`).

`naddr1qqy8getww3skxmr9qythwumn8ghj7un9d3shjtnwv9c8qmr9wsh8xmmeqyxhwumn8ghj7mn0wvhxcmmvqgsznvar8m4x8qszf0sp86aj4v838a8gtfsf26c2dqsw29erkq9pc0srqsqqpzfeaafv4x`

## Disclaimer

This project is 100% vibecoded.

[![AI Slop](https://narusenia.github.io/ai-slop-badge/badges/ai-slop-mini-clean.svg)](https://narusenia.github.io/ai-slop-badge/)
