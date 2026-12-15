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

| Attribute | Form                                                                            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relays`  | `wss://relay.example.com,wss://relay2.example.com` (comma-separated relay URLs) | When set, they are the relay set and cannot be changed in the UI; changing the attribute replaces the set, and removing it (or setting it empty) returns to the settings saved on the same origin. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. When omitted, viewers can change relays in the UI (the settings saved on the same origin are used)                                                                                                                                                                                                                                                                                                                                                   |
| `pubkey`  | hex, `npub1...`, or `session`                                                   | The public key of the user whose follow feed is shown. Changing the attribute switches the user; removing it or giving an invalid value clears the public key. With `session`, the embedding page's `window.nostr` (NIP-07) is read once when the element connects or the attribute changes to `session` (waiting up to 12 seconds for it to appear), with `getPublicKey()` only — it never signs — and that public key is used; if it never appears or the read fails, the viewer stays without a public key, and later login or logout on the embedding page is not followed (reconnect, or change the attribute away and back, to read it again). The key is not saved. When omitted, no public key is used until this attribute is set, and `window.nostr` is not read |
| `theme`   | `light` or `dark`                                                               | Fixes the theme (the theme switch button is not shown); changing the attribute changes the theme, and removing it returns to the saved theme setting. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. When omitted, the saved theme setting is used                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `lang`    | A language tag, such as `ja` or `en`                                            | UI language. Unsupported languages fall back to English. When omitted, it follows the page's `<html lang>`, and falls back to Japanese if that is absent too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### Methods

Call methods after the element is connected; calling them before connection throws.

- `clearLocalData()`: delete everything this component saved — settings and caches (profiles, relay lists) in the same origin's localStorage (`tentacle-settings`) and IndexedDB (`tentacle`), shared by embeds on that origin. The user from the `pubkey` attribute and the relays from the `relays` attribute stay. Returns a promise that resolves when deletion finishes

### Events

- `tentacle-ready`: fired each time the element is connected, with `detail: { pubkey, keyMode, relays }` (`pubkey` is `null` when no public key is set; `keyMode` is `"session"` when the `pubkey` attribute is `session`, `"pubkey"` otherwise, including then. With `pubkey="session"`, `pubkey` stays `null` until the key is fetched, then `tentacle-pubkey-change` fires)
- `tentacle-pubkey-change`: fired when the effective public key changes, with `detail: { pubkey }` (`null` when no public key is set)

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
