<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle icon" />
</p>

# Tentacle

English | [日本語](./README.ja.md)

A web viewer for subscribing to Nostr text notes and enjoying the atmosphere. It targets only the relays set up in advance, and shows each post it finds linked to the relays it came from.

When the same post is found on multiple relays, it is shown once, linked to every relay that delivered it.

Live site: https://ikanoasi10.github.io/tentacle/

## Live site query parameters

The live site imports query parameters once at startup, saves them as settings, and removes them from the URL. Names and values match the embed attributes below, except `pubkey` is not accepted, `data-saver` takes no value, `1`, or `true` for on and `0` or `false` for off, and `lang` applies only to that visit. An empty value resets that setting, except `data-saver`, where an empty value turns it on. `relays` may be repeated, replaces the saved set, excludes local relays and, on https, `ws://` relays, and keeps at most 32 relays; if every relay is excluded, `relays` is ignored. Invalid values are ignored one key at a time. Parameters other than `relays` use the first value. Encode `#` in `custom-theme` colors as `%23`.

```
https://ikanoasi10.github.io/tentacle/?relays=wss%3A%2F%2Frelay.example.com&feed=buzz&theme=dark
```

## Embed

Place one viewer per page. It is display-only: controls and saved settings belong to the embedding page. Never write a secret key (`nsec1...` or hex); only a public key is needed.

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer style="height: 100vh" relays="wss://relay.example.com"></tentacle-viewer>
```

### Attributes

Changes are reflected dynamically. An invalid `relays`, `pubkey`, `feed`, `theme`, or `custom-theme` hides the viewer until corrected or removed.

- `relays` — Space-separated relay URLs. The relays to connect to. If omitted, there are no relays and no posts are shown.
- `pubkey` — `npub1...`, 64-character lowercase hex, or `nprofile1...`. The user whose following feed is shown. If omitted, no public key is set.
- `feed` — `public`, `follow`, or `buzz`. `public` is all posts, `follow` is posts by the pubkey user and the users they follow, and `buzz` is recent popular posts ranked by an algorithm (`follow` without `pubkey` shows `public`). If omitted, it is `public`.
- `theme` — `light`, `dark`, or `custom`. The display theme. If omitted, it follows the system.
- `custom-theme` — `"#background,#surface,#accent"` in 6-digit hex. The colors for `theme="custom"`. If omitted, the built-in custom theme is used.
- `lang` — A language tag. The display language (English unless it starts with `ja`). If omitted, it follows the page language, then the browser language, or Japanese if there is none.
- `data-saver` — No value; presence only. When present, images and reactions are omitted. If omitted, images and reactions are shown.

### Events

Events bubble to `document`. Relay URLs in `detail` are normalized:

- `tentacle-relay-status` — `detail.url`, `detail.status` (`connecting` / `open` / `closed` / `error`).
- `tentacle-relay-move` — drag ended; `detail.positions` holds every node position as `{ [url]: { x, y } }`, as fractions of the stage size.
- `tentacle-cards-change` — `detail.count` is the number of cards.

### Method

- `clearCache()` — `document.querySelector("tentacle-viewer").clearCache()` deletes the IndexedDB profile and relay-list cache; returns a promise. Best-effort.

## Develop

```sh
mise install   # node 26 (see engines / mise.toml), hk
hk install     # git hooks: staged check on commit, full check + test on push
npm ci
npm run dev    # dev server (regenerates licenses first, like build)
npm run build  # static build in dist/
npm run build:lib # library build in dist-lib/
mise run check # lint + format check (same as npm run check)
mise run test  # tests (same as npm test)
```

## Napplet (Experimental)

Also published as a NIP-5D napplet (kind 35129, d is `tentacle`).

`naddr1qqy8getww3skxmr9qythwumn8ghj7un9d3shjtnwv9c8qmr9wsh8xmmeqyxhwumn8ghj7mn0wvhxcmmvqgsznvar8m4x8qszf0sp86aj4v838a8gtfsf26c2dqsw29erkq9pc0srqsqqpzfeaafv4x`

## Disclaimer

This project is 100% vibecoded.

[![AI Slop](https://narusenia.github.io/ai-slop-badge/badges/ai-slop-mini-clean.svg)](https://narusenia.github.io/ai-slop-badge/)
