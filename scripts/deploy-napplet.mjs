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
const sec = { value: null };
const secIndex = args.indexOf("--sec");
if (secIndex >= 0) {
  sec.value = args[secIndex + 1];
} else if (args.includes("--prompt-sec") && !process.stdin.isTTY) {
  sec.value = await new Promise((resolve) => {
    const buf = { data: "" };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (buf.data += chunk));
    process.stdin.on("end", () => resolve(buf.data.trim()));
  });
}

if (sec.value) {
  const privkey = Buffer.from(decodeBech32(sec.value, "nsec"));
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
  stdio: [sec.value ? "pipe" : "inherit", "inherit", "inherit"],
});
if (sec.value) {
  child.stdin.end(sec.value);
}
child.on("exit", (code) => process.exit(code ?? 1));
