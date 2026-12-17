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

Changes take effect immediately. An invalid `relays`, `pubkey`, `feed`, `theme`, or `custom-theme` hides the viewer until corrected or removed.

- `relays` — Comma-separated relay URLs. The relays to connect to (a URL containing a comma cannot be specified). If omitted, there are no relays and nothing is shown.
- `pubkey` — `npub1...`, 64-character lowercase hex, or `nprofile1...`. The user for the follow feed (relay hints are unused; `window.nostr` is never read). If omitted, no public key is set.
- `feed` — `public`, `follow`, or `buzz`. `public` is all posts, `follow` is the `pubkey` user and their follows, and `buzz` is past posts ranked by reactions (`follow` without `pubkey` shows `public`). If omitted, it is `public`.
- `theme` — `light`, `dark`, or `custom`. The display theme. If omitted, it follows the system.
- `custom-theme` — `"#background,#surface,#accent"` in 6-digit hex. The colors for `theme="custom"`. If omitted, the built-in custom theme is used.
- `lang` — A language tag. The display language (English unless it starts with `ja`). If omitted, it follows the page language, or Japanese if there is none.
- `data-saver` — No value; presence only. When present, images and reactions are omitted. If omitted, images and reactions are shown.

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
