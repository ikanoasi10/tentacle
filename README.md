<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

The viewer can be embedded in any page as a Web Component (the `<tentacle-viewer>` element). Only one element per page works; any further elements do nothing and log a warning to the console.

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

The library (built with `build:lib`) is a single self-contained file including its dependencies. Licenses of the bundled libraries can be checked from the viewer's About card.

The element needs an explicit height.

### Attributes

- `relays`: comma-separated relay URLs. When set, they are the relay set and cannot be changed in the UI. When omitted, the settings saved on the same origin (what was added or removed in the UI) are used
- `pubkey`: hex or npub. Fixes whose follow feed is shown; no login UI is shown. Changing it switches the follow feed, and removing it clears that key (back to a saved key, if any). Invalid values are ignored. The key is host-owned and is not saved
- `auto-login`: when present, the viewer reads the host page's `window.nostr` (NIP-07 / nostr-login) with `getPublicKey()` only — it never signs — and uses that public key for the follow feed. The key is host-owned and is not saved; an `nlAuth` logout clears it again. Without this attribute nothing is read. If a `pubkey` attribute or `setPubkey()` fixes the key, that wins
- `theme`: fixes the theme to `light` / `dark` (the theme switch button is not shown)
- `lang`: UI language (`ja` / `en`). When omitted, it follows the page's `<html lang>`, and falls back to Japanese if that is absent too. Unsupported languages fall back to English

Even without attributes, viewers can change relays in the UI. The login button is not shown by default (the live site loads nostr-login and enables it with `enableLogin()`). When embedding, use the `pubkey` attribute or `setPubkey()`.

### Methods

`setPubkey()` / `clearPubkey()` may be called before the element is connected; the last call is queued and applied on connection (`setPubkey()` returns whether the value is a valid key). Other methods throw if called before connection. A key set with `setPubkey()` is host-owned and is not saved, whether or not `enableLogin()` was called; only `setPubkey(pubkey, { persist: true })` saves it. Removing the `pubkey` attribute or logging out of auto-login clears that host-owned key and returns to a saved key, if any, while `clearPubkey()` clears the saved key too and returns to a guest.

- `setPubkey(pubkey, { persist }?)` / `clearPubkey()`: set and clear the public key (hex or npub); `persist: true` saves the key, otherwise it is host-owned and not saved
- `enableLogin()`: show the login UI. The host page loads nostr-login; pressing a login button dispatches the standard `nlLaunch` event (`detail: "welcome-login"`) on `document`
- `addRelays(urls)`: add relays

### Events

- `tentacle-ready`: fired once the element is connected, with `detail: { pubkey, relays }` (`pubkey` is `null` for a guest)
- `tentacle-pubkey-change`: fired when the effective public key changes, with `detail: { pubkey }` (`null` for a guest)

Both events bubble and are composed.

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
