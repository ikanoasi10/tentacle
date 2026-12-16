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

- `relays`
  - Form: `wss://relay.example.com,wss://relay2.example.com` (comma-separated relay URLs; `ws://` and scheme-less hosts are also accepted and normalized)
  - Description: When set, they are the relay set and cannot be changed in the UI; changing the attribute replaces the set, and removing it (or setting it empty) returns to the settings saved on the same origin. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. The relays from this attribute are not saved. When omitted, viewers can change relays in the UI (the settings saved on the same origin are used; with no saved settings, it starts with no relays)
- `pubkey`
  - Form: 64-character hex, `npub1...`, `nprofile1...`, or `session`
  - Description: The user's public key, used to make the follow feed available and for easy add. Changing the attribute switches the user; removing it, giving an empty or whitespace-only value, or giving an invalid value is treated as no public key set (an invalid value logs a console warning; an empty or whitespace-only value does not). With `session`, the embedding page's `window.nostr` (NIP-07) is read once when the element connects or the attribute changes to `session` (waiting up to 12 seconds for it to appear), with `getPublicKey()` only — it never signs — and that public key is used; if it never appears or the read fails, the viewer is treated as having no public key set, and later login or logout on the embedding page is not followed (reconnect, or change the attribute away and back, to read it again). The key is not saved (except a legacy key left in old settings until the official page migrates it). When omitted, it is treated as no public key set until this attribute is set, and `window.nostr` is not read
- `theme`
  - Form: `light` or `dark`
  - Description: Fixes the theme (the theme switch button is not shown); changing the attribute changes the theme, and removing it returns to the saved theme setting. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. The theme from this attribute is not saved. When omitted, the saved theme setting is used (with no saved setting, it follows the system)
- `lang`
  - Form: A language tag, such as `ja` or `en`
  - Description: UI language; changing the attribute updates it. Unsupported languages fall back to English. When omitted, it follows the nearest `lang` attribute on the element or an ancestor (including `<html lang>`), then the browser language, and falls back to Japanese if no language can be determined

### Methods

Call methods after the element is connected; calling them before connection throws (on an inert second element, `clearLocalData()` does nothing).

- `clearLocalData()`: delete everything this component saved — settings and caches (profiles, profile misses, relay lists) in the same origin's localStorage (`tentacle-settings`), IndexedDB (`tentacle`), and Cache Storage (`tentacle-*`). These are shared by everything on that origin that uses the same keys, including the official page and other embeds, so clearing also clears their saved settings and caches. The user from the `pubkey` attribute, the relays from the `relays` attribute, and the theme from the `theme` attribute stay. Settings include relays and their positions, feed choice, theme, and data saver, so relays added for a user and the feed choice can remain after the key itself is gone. The official page saves its login key separately as `tentacle-pubkey`; clearing from an embed does not delete that key on the embedding page side, while clearing on the official page does. Other open tabs on the same origin follow the clear. Returns a promise that resolves when deletion finishes

### Events

- `tentacle-ready`: fired when the element connects and is displayed (not for an inert second element, while an attribute is invalid, or again after recovering from an invalid attribute), with `detail: { pubkey, keyMode, relays }` (`pubkey` is `null` when no public key is set; `keyMode` is `"session"` when the `pubkey` attribute is `session`, `"pubkey"` otherwise, including then. With `pubkey="session"`, `pubkey` stays `null` until the key is fetched, then `tentacle-pubkey-change` fires)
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
