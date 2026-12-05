import { spawn } from "node:child_process";
import { createECDH } from "node:crypto";
import { readFile } from "node:fs/promises";
import { decodeBech32, decodeNpub, resolveTargets } from "./resolve-targets.mjs";

const authorFile = await readFile(".napplet/author", "utf8").catch(() => "");
const npub = authorFile
  .split("\n")
  .find((line) => line.startsWith("npub1"))
  ?.trim();
if (!npub) {
  console.error("deploy-napplet: no author npub in .napplet/author yet");
  process.exit(3);
}

const args = process.argv.slice(2);
let secret = null;
const secIndex = args.indexOf("--sec");
if (secIndex >= 0) {
  secret = args[secIndex + 1];
} else if (args.includes("--prompt-sec") && !process.stdin.isTTY) {
  secret = await new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data.trim()));
  });
}

if (secret) {
  const privkey = Buffer.from(decodeBech32(secret, "nsec"));
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(privkey);
  const pubkey = ecdh.getPublicKey("hex", "compressed").slice(2);
  if (pubkey !== decodeNpub(npub)) {
    console.error("deploy-napplet: the signing key does not match .napplet/author");
    process.exit(4);
  }
}

const { relays, servers } = await resolveTargets(npub);
if (relays.length === 0 || servers.length === 0) {
  console.error("deploy-napplet: the author key has no usable kind:10002 / kind:10063 yet");
  process.exit(3);
}

const targetArgs = [
  ...relays.flatMap((r) => ["--relay", r]),
  ...servers.flatMap((s) => ["--server", s]),
];
const child = spawn("napplet", ["deploy", ...targetArgs, ...args], {
  stdio: [secret ? "pipe" : "inherit", "inherit", "inherit"],
});
if (secret) {
  child.stdin.end(secret);
}
child.on("exit", (code) => process.exit(code ?? 1));
