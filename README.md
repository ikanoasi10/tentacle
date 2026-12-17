<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

Place one viewer per page. It is display-only: controls and saved settings belong to the embedding page. Never write a secret key (`nsec1...` or hex); only a public key is needed.

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer style="height: 100vh" relays="wss://relay.example.com"></tentacle-viewer>
```

### Attributes

All optional, and changes take effect immediately. An invalid `relays`, `pubkey`, `feed`, `theme`, or `custom-theme` hides the viewer until corrected or removed.

- `relays` — comma-separated relay URLs (a URL containing a comma cannot be specified). Omitted or empty: no relays, nothing shown.
- `pubkey` — `npub1...`, 64-character lowercase hex, or `nprofile1...` (relay hints unused; `window.nostr` is never read). Omitted or empty: no public key.
- `feed` — `public` (default), `follow` (the `pubkey` user and their follows; without `pubkey`, shows `public`), or `buzz` (past posts ranked by reactions).
- `theme` — `light`, `dark`, or `custom`. Omitted: follows the system.
- `custom-theme` — `"#background,#surface,#accent"`, 6-digit hex. Omitted or empty: built-in custom theme.
- `lang` — `ja` or `en`; other language tags use English.
- `data-saver` — present: omit images and reactions.

### Events

Events bubble to `document`. To catch the first `tentacle-ready`, replace the script tag above with a module that registers the listener before importing the viewer:

```html
<script type="module">
  document.addEventListener("tentacle-ready", (e) => console.log(e.detail.relays));
  await import("https://ikanoasi10.github.io/tentacle/tentacle-viewer.js");
</script>
```

- `tentacle-ready` — connected and displayed; `detail.relays` is the current relay URLs.
- `tentacle-relay-status` — `detail.url`, `detail.status` (`connecting` / `open` / `closed` / `error`).
- `tentacle-relay-move` — drag ended; `detail.positions` holds every node position as `{ [url]: { x, y } }`.
- `tentacle-cards-change` — `detail.count` is the number of cards.

### Method

- `clearCache()` — `document.querySelector("tentacle-viewer").clearCache()` deletes the IndexedDB profile and relay-list cache; returns a promise. Best-effort.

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
