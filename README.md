<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

There are two embeddable elements. Place only one of them on a page, and give it an explicit CSS height.

- `<tentacle-viewer>` is display-only apart from its About card and dragging relay nodes. Feed switching, relay settings, theme controls, login, and saving settings are the embedding page's (the host's) job; the host drives the viewer through the attributes, properties, methods, and events below.
- `<tentacle-host>` contains a viewer and provides the official page's chrome: feed, relay settings, theme, login, and settings saved on the same origin.

Only one viewer works per page. Placing both elements, or more than one of either, is unsupported and logs a console warning: a second viewer (including a host's inner viewer) or a second host stays inert, so a host placed after a viewer shows its chrome but cannot display posts. An inert element does not take over automatically when the first is removed; reconnect it to activate it.

Both scripts are self-contained, including their dependencies. Licenses of the bundled libraries can be checked from the viewer's About card.

### Viewer: `<tentacle-viewer>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

The viewer does not save the attribute or property values below; persistence is the host's job. It does keep its own same-origin cache of profiles, profile misses, and relay lists in IndexedDB (`tentacle`), which `clearCache()` deletes.

#### Attributes and properties

Attributes and properties are different ways of passing values to the element:

- Attributes are strings in HTML (or, for `data-saver`, mere presence). Write them in markup or change them with `setAttribute()` / `removeAttribute()`. They can be present before the script loads, and changes after connection take effect immediately (for `data-saver`, this changes subscriptions and newly shown cards; cards already displayed stay until they leave).
- Properties are JavaScript values assigned to the element object. They carry arrays and objects that do not fit in an HTML attribute. Assign them after `tentacle-viewer.js` has loaded, either before or after the element is connected. Assigning replaces the whole value; mutating an array or object read back from a property does not update the viewer.
- `relays` is the only setting with both an attribute and a property, and both operate on the same relay set (see below). The other attributes have no corresponding Tentacle property, and assigning e.g. `viewer.feed = "follow"` has no effect; the exception is the standard `lang` property, which reflects the `lang` attribute. `customTheme` / `relayPositions` are property-only: writing attributes with those names has no effect.

```js
const viewer = document.querySelector("tentacle-viewer");
viewer.relays = ["wss://relay.example.com", "wss://relay2.example.com"];
viewer.setAttribute("theme", "custom");
viewer.customTheme = { bg: "#101418", surface: "#1b222b", accent: "#57a7ff" };
```

#### Attributes

All attributes are optional.

- `relays`
  - Form: `wss://relay.example.com,wss://relay2.example.com` (comma-separated relay URLs; `ws://` and scheme-less hosts are also accepted, and values are normalized and de-duplicated)
  - Description: The current relay set, shared with the `relays` property. Changing the attribute replaces the set; removing it (or setting it empty) while connected means no relays, unless the current set came from a comma-containing `relays` property and the attribute is already absent; assign `viewer.relays = []` to clear that set. Empty entries are ignored. A value containing an invalid URL logs a console error and the viewer is not displayed until every invalid attribute is corrected or removed. When omitted, it starts with no relays unless the `relays` property was assigned before connection
- `pubkey`
  - Form: 64-character lowercase hex, `npub1...`, or `nprofile1...` (relay hints in an `nprofile` are not used)
  - Description: The user's public key, used for the follow feed and `fetchReadRelays()`. Changing the attribute switches the user; removing it, giving an empty or whitespace-only value, or giving an invalid value is treated as no public key set (an invalid value logs a console warning; an empty or whitespace-only value does not). The viewer never reads `window.nostr` and never saves the key. When omitted, it is treated as no public key set
- `feed`
  - Form: `public`, `follow`, or `buzz`
  - Description: The feed to show. `follow` needs a `pubkey`; without one the public feed is shown while the attribute keeps its value. An invalid value (including one with surrounding whitespace) logs a console error and the viewer is not displayed until every invalid attribute is corrected or removed. When omitted (or empty or whitespace-only), the public feed is shown
- `theme`
  - Form: `light`, `dark`, or `custom`
  - Description: The theme. `custom` uses the `customTheme` property, or a built-in custom theme if that property is unset or invalid. An invalid value (including one with surrounding whitespace) logs a console error and the viewer is not displayed until every invalid attribute is corrected or removed. When omitted (or empty or whitespace-only), it follows the system. The viewer also sets `data-theme="light"` on the element when the resolved theme is light (and removes it otherwise) and, for `custom`, writes inline `--t-*` custom properties and `color-scheme`
- `data-saver`
  - Form: Present or absent (the value does not matter; `data-saver="false"` still enables it)
  - Description: When present, images and reactions are omitted. When omitted, they are shown
- `lang`
  - Form: A language tag, such as `ja` or `en`
  - Description: UI language (`ja` and `en` are supported; other valid language tags use English); changing the attribute updates it. When omitted, it follows the nearest `lang` attribute on the element or an ancestor (including `<html lang>`) at connection, then the browser language, and falls back to Japanese if no language can be determined; an empty or invalid nearest `lang` falls back to the browser language. Later changes are tracked on the element itself and on `<html lang>`, not on other ancestors

#### Properties

- `relays`
  - Form: `string[]` of relay URLs (`ws://` and scheme-less hosts are also accepted, and values are normalized and de-duplicated)
  - Description: The same relay set as the `relays` attribute, in array form, so URLs containing commas can be passed. After connection, reading it returns the current normalized URLs; before connection it returns the last assigned property value, not a not-yet-read attribute. Assigning it reflects the set back into the `relays` attribute as a comma-separated string, except when a URL contains a comma: then the attribute is removed, so an absent attribute does not always mean an empty set; read the property for the actual set. Whether before or after connection, whichever of the attribute and property was last set to a value wins; removing the attribute before connection or while disconnected does not clear a set previously assigned through the property, so assign `[]` to clear it. Assigning `null` or `undefined` means no relays; an empty-string entry is invalid. While connected, an invalid entry logs a console error and the viewer is not displayed until a valid `relays` property is assigned or the attribute is changed or removed (and any other invalid attribute is corrected); an invalid assignment before connection is discarded when the element connects. When never assigned, it mirrors the `relays` attribute after connection
- `customTheme`
  - Form: `{ bg, surface, accent }` with `#rrggbb` hex colors, or `undefined`
  - Description: Colors used when `theme="custom"`; derivation and contrast floors are applied by the viewer. Assigning an invalid value (or `undefined`) unsets it, and the built-in custom theme is used instead. There is no `customTheme` attribute. When never assigned, it is `undefined`
- `relayPositions`
  - Form: `{ [url]: { x, y } }`, node positions as fractions of the stage
  - Description: Initial or replacement node positions, keyed by normalized relay URL; entries without finite `x` / `y` numbers are ignored. Reading it returns only positions that were assigned or dragged, not automatically placed positions, so the host can save and restore those. There is no `relayPositions` attribute. When never assigned, nodes are placed automatically

#### Methods

Except for `closeAbout()`, call methods after the element is connected; calling them before connection, or while `relays` / `theme` / `feed` is invalid, throws. On an inert additional viewer they do nothing (`fetchReadRelays()` resolves to `[]`, `relayStatus()` returns `"closed"`, and `clearCache()` resolves).

- `fetchReadRelays()`: fetch the `pubkey` user's kind:10002 read relays (from the current relay set, or built-in lookup relays when the set is empty) and return them as normalized URLs, without changing the relay set; merging them (including which local relays to accept) is the host's decision. Returns an empty array when no public key is set or the list cannot be fetched
- `closeAbout()`: close the About card if it is open; does nothing if it is not open
- `relayStatus(url)`: the connection status of a relay (`connecting`, `open`, `closed`, or `error`); an invalid URL, or a relay outside the current set, returns `"closed"`
- `clearCache()`: delete the viewer's own caches (profiles, profile misses, and relay lists in IndexedDB `tentacle`), clear displayed cards, and cancel in-flight fetching. Settings and keys belong to the host and are not touched. Returns a promise that resolves when deletion finishes; deletion is best-effort and failures only log a warning

#### Events

All events bubble and are composed. Attach listeners before connecting the element if you need the initial `tentacle-ready`.

- `tentacle-ready`: fired when the element connects and is displayed (not for an inert additional viewer or while an attribute is invalid; it fires when an initially invalid viewer is first corrected, but not again when a displayed viewer recovers from an invalid attribute), with `detail: { relays }` holding the current normalized relay URLs
- `tentacle-relay-status`: fired when a relay's connection status changes, with `detail: { url, status }`
- `tentacle-relay-move`: fired when a relay node drag ends, even if it did not move, with `detail: { url, x, y }`
- `tentacle-cards-change`: fired when the number of cards changes, and also on connection and when the feed, relay set, or cache is reset, with `detail: { count }`
- `tentacle-about-activate`: fired when the About card's avatar is tapped, with `detail: { egg }`
- `tentacle-about-change`: fired when the About card opens or closes, with `detail: { open }`
- `tentacle-boot-done`: fired once per element when the boot screen has finished; it does not fire again on reconnect
- `tentacle-busy-change`: fired when the loading indicator turns on or off, with `detail: { busy }`

### Host: `<tentacle-host>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-host.js"></script>
<tentacle-host style="height: 100vh"></tentacle-host>
```

The host provides the official page's UI, including the login dialog, and saves settings and the login key in same-origin local storage (`tentacle-settings` and `tentacle-pubkey`). Unlike the viewer, it takes no `relays` / `pubkey` / `feed` / `theme` / `data-saver` attributes and has no corresponding properties; those are managed through its UI and saved settings. Its only input attribute is `lang`; like the viewer, it sets `data-theme="light"` on itself when the resolved theme is light (and removes it otherwise) and writes inline `--t-*` custom properties and `color-scheme` for a custom theme. set it on the host element itself for consistent host and viewer language, because an ancestor `lang` may not reach the inner viewer the same way. Its `clearLocalData()` method returns a promise and deletes Tentacle's saved settings, saved login key, viewer caches, and app shell caches (best-effort; storage written by the bundled nostr-login itself is not deleted). Call it while the host is connected to delete the viewer's caches too; before connection or after disconnection, the viewer caches may remain; on an inert second host it does nothing and resolves. Viewer events bubble out through the host with the host as their target. Other properties and methods on the host element are not part of the embed API.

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
