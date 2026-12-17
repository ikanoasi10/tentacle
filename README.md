<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

Place one `<tentacle-viewer>` on a page and give it an explicit CSS height. It is display-only apart from its About card (app information and licenses; press outside the viewer to close it) and dragging relay nodes: feed switching, relay settings, theme controls, login, and saving settings are the embedding page's job. Login is not required, and with no relays it displays nothing. Additional viewers are inert (placed but showing no posts, with a console warning) and do not take over when the first is removed; to activate one, remove the first viewer, then remove and reinsert the inert one.

> **Never write a secret key (`nsec1...` or secret-key hex) in HTML, JavaScript, or attributes.** Tentacle only ever needs a public key.

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

The script is self-contained, including its dependencies.

### Attributes

All attributes are optional, and settings are passed as attributes only: there are no Tentacle properties to assign (`viewer.feed = "follow"` has no effect; the standard `lang` property merely reflects the attribute). Write attributes in markup or change them with `setAttribute()` / `removeAttribute()`; they may be present before the script loads, and changes after connection take effect immediately. An invalid `relays`, `feed`, or `theme` logs a console error and hides the viewer until every invalid attribute is corrected or removed; `feed` and `theme` values must match exactly, so surrounding whitespace makes them invalid.

- `relays` — Form: comma-separated relay URLs, such as `wss://relay.example.com,wss://relay2.example.com` (`ws://` and scheme-less hosts are also accepted). Description: the current relay set; values are normalized (a scheme-less host gets `wss://`; surrounding whitespace, trailing slashes, fragments, and userinfo are removed; the host is lowercased) and de-duplicated, empty entries are ignored, and a URL containing a comma cannot be specified. Changing the attribute replaces the set. When omitted, removed, or set empty while connected, there are no relays.
- `pubkey` — Form: 64-character lowercase hex, `npub1...`, or `nprofile1...` (relay hints in an `nprofile` are not used). Description: the user's public key, used for the follow feed and `fetchReadRelays()`; changing it switches the user. The viewer never reads `window.nostr`. When omitted, removed, or given an empty, whitespace-only, or invalid value, no public key is set (only an invalid value logs a console warning).
- `feed` — Form: `public`, `follow`, or `buzz`. Description: `public` shows posts arriving from the relays, `follow` shows posts by the `pubkey` user and the users they follow, and `buzz` shows past posts ranked by reactions. **With `follow` but no valid `pubkey`, the public feed is shown instead while the attribute keeps the value `follow`, with nothing on screen announcing the switch.** When omitted, empty, or whitespace-only, the public feed is shown.
- `theme` — Form: `light`, `dark`, or `custom`. Description: the theme; `custom` uses the `custom-theme` attribute. The viewer sets `data-theme="light"` on the element when the resolved theme is light and removes it otherwise, and for `custom` writes inline `--t-*` custom properties and `color-scheme`. When omitted, empty, or whitespace-only, it follows the system.
- `custom-theme` — Form: three comma-separated `#rrggbb` colors in background, surface, accent order, such as `#101418,#1b222b,#57a7ff` (spaces around the commas are allowed; `#fff` is invalid). Description: base colors for `theme="custom"`: the background is a gradient from the first, cards and panels mix the second with the first, the third colors lines, links, and buttons, and text, muted, and accent colors are derived or adjusted to meet contrast floors. The background is opaque, with no transparent-background setting. When invalid or omitted, the built-in custom theme is used.
- `data-saver` — Form: present or absent; the value does not matter, so `data-saver="false"` still enables it. Description: when present, images and reactions are omitted; changing it affects subscriptions and newly shown cards, while displayed cards stay until they leave. When omitted, images and reactions are shown.
- `lang` — Form: a language tag, such as `ja` or `en`. Description: the UI language (`ja` and `en` are supported; other valid tags use English). When omitted, it follows the nearest `lang` on the element or an ancestor (including `<html lang>`) at connection, then the browser language, then Japanese if no language can be determined; an empty or invalid nearest `lang` falls back to the browser language, and later changes are tracked only on the element itself and on `<html lang>`.

### Methods

Call methods after the element is connected; calling them before connection, or while `relays`, `theme`, or `feed` is invalid, throws. On an inert viewer they do nothing (`fetchReadRelays()` resolves to `[]`, `relayStatus()` returns `"closed"`, and `clearCache()` resolves).

- `fetchReadRelays()`: fetch the `pubkey` user's kind:10002 read relays (from the current relay set, or built-in lookup relays when the set is empty) and return them as normalized URLs without changing the set; whether and how to merge them, including which local relays to accept, is the embedding page's decision. Returns `[]` when no public key is set or the list cannot be fetched.
- `relayStatus(url)`: the connection status of a relay (`connecting`, `open`, `closed`, or `error`); an invalid URL, or a relay outside the current set, returns `"closed"`.
- `clearCache()`: delete the cache described below, clear displayed cards, and cancel in-flight fetching, returning a promise that resolves when deletion finishes. Deletion is best-effort: a failure only logs a warning, and the promise can resolve with some cache remaining.

### Events

All events bubble and are composed, so listeners on ancestor elements, including outside the viewer's shadow DOM, receive them. Attach listeners before connecting the element if you need the initial `tentacle-ready`.

- `tentacle-ready`: fired when the element connects and is displayed (not for an inert viewer or while an attribute is invalid; it fires when an initially invalid viewer is first corrected, but not again when a displayed viewer recovers from an invalid attribute), with `detail: { relays }` holding the current normalized relay URLs.
- `tentacle-relay-status`: fired when a relay's connection status changes, with `detail: { url, status }`.
- `tentacle-relay-move`: fired when a relay node drag ends, even if it did not move, with `detail: { positions }` holding every current relay node position as `{ [url]: { x, y } }` (fractions of the stage).
- `tentacle-cards-change`: fired when the number of cards changes, and also on connection and when the feed, relay set, or cache is reset, with `detail: { count }`.

### What is stored, and how to delete it

The viewer does not save attribute values, including `pubkey`. The only data it stores is a cache in IndexedDB (`tentacle`): profiles (name and picture), profile misses (records that a profile was not found), and authors' relay lists, each capped at 1000 entries. Entries are pruned by fetch time (profiles and relay lists after 30 days, misses after 6 hours) when the viewer next connects and on similar occasions, so they can remain while the page is not opened; `clearCache()` deletes them. The cache is shared by pages on the same origin (the same scheme, host, and port; the path does not separate it), subject to the browser's storage partitioning and settings. Tentacle sets no cookies, and the embed script registers no service worker.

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
