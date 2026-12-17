<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Embed

There are two embeddable elements. Choose based on your use, place only one of them on a page, and give it an explicit CSS height (for example `height: 100vh` for a full screen, or `height: 70vh` for part of a page).

| Use                                                                                 | Element                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A venue monitor, or any page where people on the spot change relays, feed, or theme | `<tentacle-host>`: paste in the script and element and use its on-screen controls. Initial relays cannot be embedded in HTML, so set them up beforehand in the same browser                   |
| Your own UI and your own saving of settings (for example a React app)               | `<tentacle-viewer>`: drive it from your page through the attributes, properties, methods, and events below                                                                                    |
| A fixed display, such as an OBS browser source with fixed relays, feed, and theme   | `<tentacle-viewer>`: set attributes in HTML. Custom colors and relay node positions need JavaScript properties (see `customTheme` / `relayPositions`), and with no relays it displays nothing |

Login is not required for either element: the public feed and the buzz feed (past posts ranked by reactions) work without it. Among the feeds, only the follow feed needs a user's public key, given as the viewer's `pubkey` attribute or obtained through the host's login. (The host's easy relay import may still prompt for login, and `fetchReadRelays()` uses the public key.)

- `<tentacle-viewer>` is display-only apart from its About card (the card with app information and licenses) and dragging relay nodes. Feed switching, relay settings, theme controls, login, and saving settings are the embedding page's job.
- `<tentacle-host>` contains a viewer and provides the official page's on-screen UI: feed, relay settings, theme, login, and settings saved in the browser. It is not a server; "host" here means the element that hosts the viewer on your page.

Only one viewer works per page. Placing both elements, or more than one of either, is unsupported and logs a console warning: a second viewer (including a host's inner viewer) or a second host stays inert (inactive: it is placed on the page but displays no posts), so a host placed after a viewer shows its on-screen UI but cannot display posts. An inert element does not take over automatically when the first is removed; to activate it, remove the first element, then remove the inert element from the page and insert it again (for a host whose inner viewer is inert, re-insert the host itself). Properties assigned while inert are discarded, so assign `relays` / `customTheme` / `relayPositions` again after re-inserting.

> **Never write a secret key (`nsec1...`, or secret-key hex) in HTML, JavaScript, attributes, or properties.** Tentacle only ever needs a public key (`npub1...`, public-key hex, or `nprofile1...`), and Tentacle itself saves only the public key obtained through the host's login. The bundled nostr-login library handles login separately and may keep its own login data in browser storage, which Tentacle does not delete; on a shared PC, delete the browser's site data to remove everything (see ["What is stored, and how to delete it"](#what-is-stored-and-how-to-delete-it)).

Both scripts are self-contained, including their dependencies. Licenses of the bundled libraries can be checked from the viewer's About card.

### Viewer: `<tentacle-viewer>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

With no `relays` attribute or property, the viewer starts with no relays and displays nothing until the embedding page gives it some. The viewer does not save the attribute or property values below; persistence is the embedding page's job. It does keep its own cache of profiles, profile misses (records that a profile was not found), and relay lists in IndexedDB (`tentacle`), the browser's built-in database, which `clearCache()` deletes. That cache is shared by every page on the same origin: the same scheme, host, and port. A different path on the same origin still shares it; a different subdomain or port does not. See ["What is stored, and how to delete it"](#what-is-stored-and-how-to-delete-it).

#### Attributes and properties

Attributes and properties are different ways of passing values to the element:

- Attributes are strings in HTML (or, for `data-saver`, mere presence). Write them in markup or change them with `setAttribute()` / `removeAttribute()`. They can be present before the script loads, and changes after connection take effect immediately (for `data-saver`, this changes subscriptions and newly shown cards; cards already displayed stay until they leave).
- Properties are JavaScript values assigned to the element object. They carry arrays and objects that do not fit in an HTML attribute. Assign them after `tentacle-viewer.js` has loaded, either before or after the element is connected. Assigning replaces the whole value; mutating an array or object read back from a property does not update the viewer.
- `relays` is the only setting with both an attribute and a property, and both operate on the same relay set (see below). The other attributes have no corresponding Tentacle property, and assigning e.g. `viewer.feed = "follow"` has no effect; the exception is the standard `lang` property, which reflects the `lang` attribute. `customTheme` / `relayPositions` are property-only: writing attributes with those names has no effect.

In short:

| Setting          | Attribute     | Property             | If invalid, or omitted                                                                                                                                            |
| ---------------- | ------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relays`         | yes           | yes                  | An invalid URL hides the viewer until fixed (an invalid property assigned before connection is discarded instead); with neither attribute nor property, no relays |
| `pubkey`         | yes           | no                   | Invalid is treated as no public key set, with a console warning; omitted or empty also means no public key set, without a warning                                 |
| `feed`           | yes           | no                   | Invalid hides the viewer; omitted or empty shows the public feed, as does `follow` without a valid `pubkey`                                                       |
| `theme`          | yes           | no                   | Invalid hides the viewer; omitted or empty follows the system                                                                                                     |
| `data-saver`     | presence only | no                   | Turns on omitting images and reactions; any value, including `"false"`, turns it on, and omitted turns it off                                                     |
| `lang`           | yes           | standard `lang` only | Empty or invalid falls back as described below                                                                                                                    |
| `customTheme`    | no            | yes                  | With `theme="custom"`, invalid or unset uses the built-in custom theme                                                                                            |
| `relayPositions` | no            | yes                  | Entries without finite `x` / `y` numbers are ignored; omitted means automatic placement                                                                           |

For `relays`, pick one route and stick to it: the attribute for a set fixed in HTML, or the property for a set managed in JavaScript (and read the property for the actual set). Mixing the two is where the "last one set wins" and comma rules below start to matter.

> **Follow-feed fallback:** with `feed="follow"` but a missing or invalid `pubkey`, the public feed is shown instead, while the attribute keeps the value `follow`. Nothing on screen announces the switch, so check `pubkey` before relying on the follow feed, for example on a stream.

```js
const viewer = document.querySelector("tentacle-viewer");
viewer.relays = ["wss://relay.example.com", "wss://relay2.example.com"];
viewer.setAttribute("theme", "custom");
viewer.customTheme = { bg: "#101418", surface: "#1b222b", accent: "#57a7ff" };
```

#### Attributes

All attributes are optional.

- `relays`
  - Form: `wss://relay.example.com,wss://relay2.example.com` (comma-separated relay URLs; `ws://` and scheme-less hosts are also accepted, and values are parsed as URLs and normalized, then de-duplicated: for example a scheme-less host gets `wss://`, surrounding whitespace, trailing slashes, fragments, and userinfo are removed, and the host is lowercased, so `relay.example.com/` and `wss://relay.example.com` are the same relay)
  - Description: The current relay set, shared with the `relays` property. Changing the attribute replaces the set; removing it (or setting it empty) while connected means no relays, unless the current set came from a comma-containing `relays` property and the attribute is already absent; assign `viewer.relays = []` to clear that set. Empty entries are ignored. A value containing an invalid URL logs a console error and the viewer is not displayed until every invalid attribute is corrected or removed. When omitted, it starts with no relays unless the `relays` property was assigned before connection
- `pubkey`
  - Form: 64-character lowercase hex, `npub1...`, or `nprofile1...` (relay hints in an `nprofile` are not used)
  - Description: The user's public key, used for the follow feed and `fetchReadRelays()`. Changing the attribute switches the user; removing it, giving an empty or whitespace-only value, or giving an invalid value is treated as no public key set (an invalid value logs a console warning; an empty or whitespace-only value does not). The viewer never reads `window.nostr` and never saves the key. When omitted, it is treated as no public key set
- `feed`
  - Form: `public`, `follow`, or `buzz`
  - Description: The feed to show: `public` shows posts arriving from the relays, `follow` shows posts by the `pubkey` user and the users they follow, and `buzz` shows past posts ranked by reactions. `follow` needs a valid `pubkey`; without one the public feed is shown while the attribute keeps its value (see the fallback warning above). An invalid value (including one with surrounding whitespace) logs a console error and the viewer is not displayed until every invalid attribute is corrected or removed. When omitted (or empty or whitespace-only), the public feed is shown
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
  - Description: Colors used when `theme="custom"`: `bg` is the page background, `surface` is the base color of cards and panels, and `accent` colors lines, links, and buttons. These are base colors: the background is a gradient from `bg`, cards and panels mix `surface` with `bg`, and text, muted, and accent colors are derived or adjusted to meet contrast floors. The background is opaque; there is no transparent-background setting. Only `#rrggbb` is accepted, so `#fff` is invalid. Assigning an invalid value (or `undefined`) unsets it, and the built-in custom theme is used instead. There is no `customTheme` attribute. When never assigned, it is `undefined`
- `relayPositions`
  - Form: `{ [url]: { x, y } }`, node positions as fractions of the stage
  - Description: Initial or replacement node positions, keyed by normalized relay URL; entries without finite `x` / `y` numbers are ignored. Reading it returns only positions that were assigned or dragged, not automatically placed positions, so the embedding page can save and restore those. There is no `relayPositions` attribute. When never assigned, nodes are placed automatically

#### Methods

Except for `closeAbout()`, call methods after the element is connected; calling them before connection, or while `relays` / `theme` / `feed` is invalid, throws. On an inert additional viewer they do nothing (`fetchReadRelays()` resolves to `[]`, `relayStatus()` returns `"closed"`, and `clearCache()` resolves).

- `fetchReadRelays()`: fetch the `pubkey` user's kind:10002 read relays (from the current relay set, or built-in lookup relays when the set is empty) and return them as normalized URLs, without changing the relay set; merging them (including which local relays to accept) is the embedding page's decision. Returns an empty array when no public key is set or the list cannot be fetched
- `closeAbout()`: close the About card if it is open; does nothing if it is not open
- `relayStatus(url)`: the connection status of a relay (`connecting`, `open`, `closed`, or `error`); an invalid URL, or a relay outside the current set, returns `"closed"`
- `clearCache()`: delete the viewer's own caches (profiles, profile misses, and relay lists in IndexedDB `tentacle`), clear displayed cards, and cancel in-flight fetching. Settings and keys belong to the embedding page and are not touched. Returns a promise that resolves when deletion finishes; deletion is best-effort (it tries, but a failure only logs a warning and the promise can still resolve with some cache remaining)

#### Events

All events bubble and are composed, meaning listeners on ancestor elements, including outside the viewer's shadow DOM, receive them. Attach listeners before connecting the element if you need the initial `tentacle-ready`.

- `tentacle-ready`: fired when the element connects and is displayed (not for an inert additional viewer or while an attribute is invalid; it fires when an initially invalid viewer is first corrected, but not again when a displayed viewer recovers from an invalid attribute), with `detail: { relays }` holding the current normalized relay URLs
- `tentacle-relay-status`: fired when a relay's connection status changes, with `detail: { url, status }`
- `tentacle-relay-move`: fired when a relay node drag ends, even if it did not move, with `detail: { url, x, y }`
- `tentacle-cards-change`: fired when the number of cards changes, and also on connection and when the feed, relay set, or cache is reset, with `detail: { count }`
- `tentacle-about-activate`: fired when the About card's avatar is tapped, with `detail: { egg }`, where `egg` says whether the avatar's easter egg is now on
- `tentacle-about-change`: fired when the About card opens or closes, with `detail: { open }`
- `tentacle-boot-done`: fired once per element when the boot screen has finished; it does not fire again on reconnect
- `tentacle-busy-change`: fired when the loading indicator turns on or off, with `detail: { busy }`

### Host: `<tentacle-host>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-host.js"></script>
<tentacle-host style="height: 100vh"></tentacle-host>
```

The host provides the official page's UI, including the login dialog. Unlike the viewer, it takes no `relays` / `pubkey` / `feed` / `theme` / `data-saver` attributes and has no corresponding properties: **there are no attributes or properties for specifying initial relays, public key, feed, theme, or data saver.** They are managed through its UI and the settings saved in the browser, so on a first visit to an origin with no saved settings it starts with no relays, the public feed, the system theme, and data saver off, and login is optional. For a venue monitor, open the page beforehand in the same browser and profile that will be used at the venue (a different browser or a private window does not carry the settings over) and add the relays through the UI; they are saved on that origin, and people at the venue can still change them. If the relay set must be fixed from HTML instead, use `<tentacle-viewer>`, which has no settings UI.

The host saves settings (`tentacle-settings`) and the login public key (`tentacle-pubkey`) in same-origin `localStorage`. Tentacle itself saves only the public key, never a secret key. On a shared PC, the public key remains in the browser after the tab is closed until logout or deletion, and the settings remain until deletion; logging out does not delete them either, except that the feed returns to public. Deletion is possible without JavaScript: use the on-screen clear-cache button at the bottom left and choose "Delete settings and cache". JavaScript can also call `clearLocalData()`. Storage written by the bundled nostr-login library itself is not deleted either way; delete the browser's site data to remove that too.

Its only input attribute is `lang`; like the viewer, it sets `data-theme="light"` on itself when the resolved theme is light (and removes it otherwise) and writes inline `--t-*` custom properties and `color-scheme` for a custom theme. Set it on the host element itself for consistent host and viewer language, because an ancestor `lang` may not reach the inner viewer the same way. Its `clearLocalData()` method returns a promise and deletes Tentacle's saved settings, saved login public key, viewer caches, and app shell caches, best-effort as described below. Call it while the host is connected to delete the viewer's caches too; before connection or after disconnection, or when the host's inner viewer is inert because another viewer came first, the viewer caches may remain; on an inert second host it does nothing and resolves. Viewer events bubble out through the host with the host as their target. Other properties and methods on the host element are not part of the embed API.

### What is stored, and how to delete it

The table lists what Tentacle stores in the browser on the page's origin (same scheme, host, and port; the path does not separate it), so pages on the same origin share it, subject to the browser's storage partitioning and settings. Tentacle itself sets no cookies, and neither embed script registers a service worker.

| Where                                                | What                                                                                                                                                                                                                                                                                                            | How to delete                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Viewer attributes and properties, including `pubkey` | Not saved by the viewer                                                                                                                                                                                                                                                                                         | Delete whatever the embedding page saved itself                                               |
| IndexedDB `tentacle` (viewer and host)               | Cached profiles (name and picture), profile misses, and authors' relay lists; each capped at 1000 entries; entries are pruned by fetch time (profiles and relay lists after 30 days, misses after 6 hours) when the viewer next connects and similar occasions, so they can remain while the page is not opened | The viewer's `clearCache()`, or the host's delete button / `clearLocalData()` while connected |
| `localStorage` `tentacle-settings` (host only)       | Relays and their on/off state, relay node positions, feed, theme and custom theme, data saver                                                                                                                                                                                                                   | The host's delete button or `clearLocalData()`; the viewer's `clearCache()` does not touch it |
| `localStorage` `tentacle-pubkey` (host only)         | The login public key only; Tentacle itself never saves a secret key here                                                                                                                                                                                                                                        | Logout, or the host's delete button / `clearLocalData()`                                      |
| Cache Storage `tentacle-*`                           | The app shell cache (the official page's HTML, manifest, icons, and assets), if one exists on the origin from the official page's service worker. Deleting it does not unregister the service worker, so it can be created again when the official page is opened                                               | The host's delete button or `clearLocalData()`; the viewer's `clearCache()` does not touch it |
| nostr-login's own storage (host login)               | Login data the bundled nostr-login library saves itself                                                                                                                                                                                                                                                         | Not deleted by Tentacle; delete the browser's site data                                       |

Deletion is best-effort: a failure only logs a warning, an inert element's `clearCache()` / `clearLocalData()` resolves without deleting anything, and calling the host's `clearLocalData()` before connection or while disconnected, or using a host whose inner viewer is inert, may leave the viewer's caches behind.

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
