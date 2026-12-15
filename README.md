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

All attributes are optional.

- `relays`: comma-separated relay URLs. When set, they are the relay set and cannot be changed in the UI. When omitted, viewers can change relays in the UI (the settings saved on the same origin are used)
- `pubkey`: hex or npub. Fixes the key source to this attribute (see "Key source" below). When omitted, no key is taken from this attribute
- `auto-login`: when present, fixes the key source to the host page's login session (see "Key source" below). When omitted, `window.nostr` is not read
- `theme`: fixes the theme to `light` / `dark` (the theme switch button is not shown). When omitted, the saved theme setting is used
- `lang`: UI language (`ja` / `en`). When omitted, it follows the page's `<html lang>`, and falls back to Japanese if that is absent too. Unsupported languages fall back to English

### Key source

The key has exactly one source, decided when the element is first connected and fixed from then on:

1. With a `pubkey` attribute: that key is used. Changing the attribute switches the key; removing it or giving an invalid value returns to guest. The key is not saved and never overwrites a saved key
2. With an `auto-login` attribute: the host page's `window.nostr` (NIP-07 / nostr-login) is read with `getPublicKey()` only — it never signs — and that key is used. An `nlAuth` logout or removing the attribute returns to guest. The key is not saved and never overwrites a saved key
3. With neither: the saved key (if any) is used. A key set with `setPubkey()` is saved, and `clearPubkey()` deletes it. The login UI is shown only after `enableLogin()` is called

`pubkey` and `auto-login` cannot be combined: with both present at first connection the element stays inert and an error is logged to the console (remove one and reconnect to recover). Presence is what counts, so `pubkey=""` and `auto-login="false"` still fix that source. A `pubkey` / `auto-login` attribute added after connection only takes effect when it matches the source (changing `pubkey` in case 1, toggling `auto-login` in case 2).

### Methods

Call methods after the element is connected; calling them before connection throws.

- `setPubkey(pubkey)` / `clearPubkey()`: set and clear the public key (hex or npub). Only available in case 3, and the key is saved. An invalid value makes `setPubkey()` return `false` and leaves the key unchanged. In cases 1 and 2 they throw
- `enableLogin()`: show the login UI. Only available in case 3. The host page loads nostr-login; pressing a login button dispatches the standard `nlLaunch` event (`detail: "welcome-login"`) on `document`. Applying the result is also the host's job: on `nlAuth` login / signup, pass `window.nostr.getPublicKey()` to `setPubkey()`, and call `clearPubkey()` on logout
- `addRelays(urls)`: add relays

### Events

- `tentacle-ready`: fired each time the element is connected, with `detail: { pubkey, keyMode, relays }` (`pubkey` is `null` for a guest; `keyMode` is `"host"`, `"auto"`, or `"self"`. In case 2 `pubkey` stays `null` until the key is fetched, then `tentacle-pubkey-change` fires)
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
