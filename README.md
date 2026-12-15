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

All attributes are optional; none is required.

- `relays` (optional): comma-separated relay URLs, read when the element connects. When set, they are the fixed relay set: the viewer cannot add or remove relays in the UI, and the set is not saved over the relays saved on the same origin. An empty value counts as omitted, while a value with no valid URL fixes an empty set and still locks the UI. When omitted, the relays saved on the same origin are used (empty on a first run) and the viewer can add or remove relays in the UI
- `pubkey` (optional): hex or npub, fixing whose follow feed is shown without showing a login UI. Changing it after connection switches the follow feed; removing it clears the key only if the current key came from this attribute, returning to a saved key if any. Invalid values are ignored, and the key is host-owned and not saved. When omitted, no key is fixed by attribute, so a saved key or `auto-login` may apply instead
- `auto-login` (optional, boolean): when present, the viewer reads the host page's `window.nostr` (NIP-07 / nostr-login) with `getPublicKey()` only — it never signs — and uses that public key for the follow feed; an `nlAuth` logout, or removing the attribute, clears that key and returns to a saved key if any. The key is host-owned and not saved. When omitted, `window.nostr` and `nlAuth` are not read for a key at all, even if the host page has nostr-login
- `theme` (optional): `light` or `dark`, read when the element connects, fixing the theme and hiding the theme switch button; changing it after connection has no effect, and the fixed theme is not saved. Any other value also hides the button and follows the OS color scheme instead of the saved theme. When omitted, the theme saved on the same origin is used, or the OS color scheme if none is saved
- `lang` (optional): UI language, `ja` or `en`; changing it after connection switches the language (the element reconnects, so call `enableLogin()` again afterwards if it was enabled). When omitted, it follows the page's `<html lang>`, falls back to Japanese if that is absent too, and unsupported languages fall back to English

### Which key wins

At connection, the effective public key is decided in this order (later wins):

1. The key saved on the same origin, if any
2. The `pubkey` attribute, if set to a valid key
3. The last valid `setPubkey()` / `clearPubkey()` call made before connection, if any (an invalid `setPubkey()` is not queued and does not replace an earlier queued call)

`auto-login` starts after that. It overrides a saved key (including one saved with `{ persist: true }`), but it never overrides a host-fixed key from the `pubkey` attribute or a non-persisting `setPubkey()`. After connection, changing the `pubkey` attribute or calling `setPubkey()` switches the key, but only a host-fixed key (the attribute or a non-persisting `setPubkey()`) is protected from `auto-login`: a key set with `{ persist: true }` after connection can still be overridden by a later `nlAuth` login.

`enableLogin()` does not choose a key by itself; it only shows the login UI (see Methods). The host page decides what a login means by handling `nlAuth` and calling `setPubkey()` — with or without `{ persist: true }` — and that call then follows the `setPubkey()` rules above.

Removing the `pubkey` attribute, removing `auto-login`, or an `nlAuth` logout clears only the key that came from that source and returns to a saved key if any. `clearPubkey()` also clears the saved key and returns to a guest — but if `auto-login` is present, a later `nlAuth` login applies that key again (including after a queued pre-connection `clearPubkey()`).

As for keys, the only one saved on the same origin is a key set with `setPubkey(pubkey, { persist: true })`. Keys from the `pubkey` attribute, a plain `setPubkey()`, and `auto-login` are host-owned and never saved, whether or not `enableLogin()` was called. Likewise, `relays` and `theme` attribute values and relays added with `addRelays()` are not saved over the viewer's own saved settings.

### Methods

- `setPubkey(pubkey, { persist }?)`: set the public key (hex or npub; `pubkey` is required, `persist` is optional). Returns whether the value is a valid key; invalid values change nothing. May be called before connection — only the last pre-connection call is queued and applied on connection. The key is host-owned and not saved, unless `persist: true` is given explicitly; when `persist` is omitted, it defaults to `false`
- `clearPubkey()`: clear the public key, including any saved key, returning to a guest. May also be called before connection and queued the same way
- `enableLogin()`: show the login UI, which is hidden by default. Throws if called before connection. The host page loads nostr-login; pressing a login button dispatches the standard `nlLaunch` event (`detail: "welcome-login"`) on `document`, and the host page handles the resulting `nlAuth` event and calls `setPubkey()` itself. Without `enableLogin()`, no login button is shown
- `addRelays(urls)`: add relays (`urls` is required). Throws if called before connection. Added relays are host-provided and not saved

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
