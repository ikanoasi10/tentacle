<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

The viewer can be embedded in any page as a Web Component (the `<tentacle-viewer>` element). It is display-only apart from the About card: feed switching, relay settings, theme, login, and settings storage belong to the embedding page (the host), which drives the viewer through attributes, properties, methods, and events. Only one viewer per page works; any further elements do nothing and log a warning to the console.

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

To embed it with the official page's chrome (feed, relay settings, theme, login, and settings saved on the same origin), load `tentacle-host.js` instead and place a `<tentacle-host>` element. The host contains the viewer and provides all of that UI, including the login dialog. It also needs an explicit height, accepts a `lang` attribute, and its `clearLocalData()` method deletes the saved settings, the saved login key, and the caches. Place only one of `<tentacle-host>` / `<tentacle-viewer>` per page; a second element stays inert and logs a warning.

The library (built with `build:lib`) is self-contained including its dependencies. Licenses of the bundled libraries can be checked from the viewer's About card.

The element needs an explicit height.

### Attributes

All attributes are optional. The viewer saves none of them; persistence is the host's job.

- `relays`
  - Form: `wss://relay.example.com,wss://relay2.example.com` (comma-separated relay URLs; `ws://` and scheme-less hosts are also accepted and normalized)
  - Description: The current relay set. Changing the attribute replaces the set; removing it (or setting it empty) means no relays. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. When omitted, it starts with no relays
- `pubkey`
  - Form: 64-character hex, `npub1...`, or `nprofile1...`
  - Description: The user's public key, used for the follow feed and `fetchReadRelays()`. Changing the attribute switches the user; removing it, giving an empty or whitespace-only value, or giving an invalid value is treated as no public key set (an invalid value logs a console warning; an empty or whitespace-only value does not). The viewer never reads `window.nostr` and never saves the key. When omitted, it is treated as no public key set
- `feed`
  - Form: `public`, `follow`, or `buzz`
  - Description: The feed to show. `follow` needs a `pubkey`; without one the public feed is shown while the attribute keeps its value. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. When omitted, the public feed is shown
- `theme`
  - Form: `light`, `dark`, or `custom`
  - Description: The theme. `custom` uses the `customTheme` property. An invalid value logs a console error and the viewer is not displayed until the attribute is corrected or removed. When omitted, it follows the system
- `data-saver`
  - Form: Present or absent
  - Description: When present, images and reactions are omitted. When omitted, they are shown
- `lang`
  - Form: A language tag, such as `ja` or `en`
  - Description: UI language; changing the attribute updates it. Unsupported languages fall back to English. When omitted, it follows the nearest `lang` attribute on the element or an ancestor (including `<html lang>`), then the browser language, and falls back to Japanese if no language can be determined

### Properties

- `relays`: array of relay URLs; the same set as the `relays` attribute, for URLs that contain commas
- `customTheme`: `{ bg, surface, accent }` hex colors used when `theme="custom"`; derivation and contrast floors are applied by the viewer
- `relayPositions`: `{ [url]: { x, y } }` node positions as fractions of the stage; dragging a node fires `tentacle-relay-move` so the host can save them

### Methods

Call methods after the element is connected; calling them before connection or while an attribute is invalid throws (on an inert second element, they do nothing).

- `fetchReadRelays()`: fetch the `pubkey` user's kind:10002 read relays and return them as normalized URLs, without changing the relay set; merging them (including which local relays to accept) is the host's decision. Returns an empty array when no public key is set or the list cannot be fetched
- `closeAbout()`: close the About card if it is open
- `relayStatus(url)`: the connection status of a relay (`connecting`, `open`, `closed`, or `error`)
- `clearCache()`: delete the viewer's own caches (profiles, profile misses, and relay lists in IndexedDB `tentacle`). Settings and keys belong to the host and are not touched. Returns a promise that resolves when deletion finishes

### Events

All events bubble and are composed.

- `tentacle-ready`: fired when the element connects and is displayed (not for an inert second element, while an attribute is invalid, or again after recovering from an invalid attribute), with `detail: { relays }`
- `tentacle-relay-status`: fired when a relay's connection status changes, with `detail: { url, status }`
- `tentacle-relay-move`: fired when a relay node is dragged to a new position, with `detail: { url, x, y }`
- `tentacle-cards-change`: fired when the number of cards changes, with `detail: { count }`
- `tentacle-about-activate`: fired when the About card's avatar is tapped, with `detail: { egg }`
- `tentacle-about-change`: fired when the About card opens or closes, with `detail: { open }`
- `tentacle-boot-done`: fired when the boot screen has finished
- `tentacle-busy-change`: fired when the loading indicator turns on or off, with `detail: { busy }`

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
