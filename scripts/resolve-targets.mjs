const LOOKUP_RELAYS = [
  "wss://relaypag.es",
  "wss://purplepag.es",
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "wss://relay.ditto.pub",
];
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

export function decodeBech32(str, hrp) {
  const [h, payload] = str.split("1", 2);
  if (h !== hrp) throw new Error(`expected ${hrp}1...`);
  const data = Array.from(payload.slice(0, -6), (c) => CHARSET.indexOf(c));
  const { out } = data.reduce(
    (st, v) => {
      const acc = (st.acc << 5) | v;
      const bits = st.bits + 5;
      return bits >= 8
        ? { acc, bits: bits - 8, out: [...st.out, (acc >> (bits - 8)) & 0xff] }
        : { acc, bits, out: st.out };
    },
    { acc: 0, bits: 0, out: [] },
  );
  return out;
}

export function decodeNpub(npub) {
  return decodeBech32(npub, "npub")
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function query(relay, pubkey, found) {
  return new Promise((resolve) => {
    const state = { done: false };
    const finish = () => {
      if (!state.done) {
        state.done = true;
        try {
          ws.close();
        } catch {}
        resolve();
      }
    };
    const ws = new WebSocket(relay);
    const timer = setTimeout(finish, 6000);
    ws.onopen = () =>
      ws.send(JSON.stringify(["REQ", "targets", { authors: [pubkey], kinds: [10002, 10063] }]));
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(m.data);
        if (msg[0] === "EVENT") {
          const ev = msg[2];
          const prev = found.get(ev.kind);
          if (!prev || prev.created_at < ev.created_at) found.set(ev.kind, ev);
        }
        if (msg[0] === "EOSE") {
          clearTimeout(timer);
          finish();
        }
      } catch {}
    };
    ws.onerror = () => {
      clearTimeout(timer);
      finish();
    };
  });
}

export async function resolveTargets(npub) {
  const found = new Map();
  await Promise.all(LOOKUP_RELAYS.map((r) => query(r, decodeNpub(npub), found)));
  const relayList = found.get(10002);
  const relays = relayList
    ? [
        ...new Set(
          relayList.tags
            .filter((t) => t[0] === "r" && (t[2] === undefined || t[2] === "write"))
            .map((t) => t[1].replace(/\/$/, "")),
        ),
      ]
    : [];
  const serverList = found.get(10063);
  const servers = serverList
    ? [...new Set(serverList.tags.filter((t) => t[0] === "server").map((t) => t[1]))]
    : [];
  return { relays, servers };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const npub = process.argv[2];
  if (!npub || !npub.startsWith("npub1")) {
    console.error("usage: resolve-targets.mjs <npub>");
    process.exit(2);
  }
  const { relays, servers } = await resolveTargets(npub);
  if (relays.length === 0 || servers.length === 0) {
    console.error("resolve-targets: the author key has no usable kind:10002 / kind:10063 yet");
    process.exit(3);
  }
  console.log(`RELAYS=${relays.join(" ")}`);
  console.log(`SERVERS=${servers.join(" ")}`);
}
