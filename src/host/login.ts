import { BunkerSigner, createNostrConnectURI, parseBunkerInput } from "nostr-tools/nip46";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { NIP05_TIMEOUT_MS } from "../constants";
import { scheduleTimeout } from "../core/schedule";
import { parsePubkey } from "../core/text";

export type LoginErrorKind = "unavailable" | "rejected" | "invalid" | "timeout" | "failed";

export class LoginError extends Error {
  constructor(readonly kind: LoginErrorKind) {
    super(kind);
  }
}

export function loginErrorKind(error: unknown): LoginErrorKind {
  if (error instanceof LoginError) return error.kind;
  if (error instanceof Error && /timed out|timeout/i.test(error.message)) return "timeout";
  if (error instanceof Error && /reject|denied|cancel/i.test(error.message)) return "rejected";
  return "failed";
}

function validPubkey(value: unknown): string {
  const pubkey = typeof value === "string" ? parsePubkey(value) : null;
  if (!pubkey) throw new LoginError("failed");
  return pubkey;
}

interface Nip07 {
  getPublicKey(): Promise<string>;
}

function nip07(): Nip07 | null {
  try {
    const nostr = (window as unknown as { nostr?: Partial<Nip07> }).nostr;
    return typeof nostr?.getPublicKey === "function" ? (nostr as Nip07) : null;
  } catch {
    return null;
  }
}

export function hasNip07Extension(): boolean {
  return nip07() !== null;
}

export async function loginWithExtension(): Promise<string> {
  const nostr = nip07();
  if (!nostr) throw new LoginError("unavailable");
  try {
    return validPubkey(await nostr.getPublicKey());
  } catch (error) {
    if (error instanceof LoginError) throw error;
    throw new LoginError(loginErrorKind(error) === "failed" ? "rejected" : loginErrorKind(error));
  }
}

const NIP05_RE = /^([a-z0-9-_.]+)@((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})$/;

async function pubkeyFromNip05(value: string): Promise<string | null> {
  const match = NIP05_RE.exec(value.trim().toLowerCase());
  if (!match) return null;
  const [, name, domain] = match;
  try {
    const res = await fetch(
      `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
      {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(NIP05_TIMEOUT_MS),
      },
    );
    if (res.status !== 200) throw new LoginError("failed");
    const doc = (await res.json().catch(() => null)) as {
      names?: Record<string, unknown>;
    } | null;
    const pubkey = doc?.names?.[name];
    return typeof pubkey === "string" && /^[0-9a-f]{64}$/i.test(pubkey)
      ? pubkey.toLowerCase()
      : null;
  } catch (error) {
    if (error instanceof LoginError) throw error;
    throw new LoginError(loginErrorKind(error) === "timeout" ? "timeout" : "failed");
  }
}

export async function loginWithPubkeyInput(value: string): Promise<string> {
  const pubkey = parsePubkey(value) ?? (await pubkeyFromNip05(value));
  if (!pubkey) throw new LoginError("invalid");
  return pubkey;
}

const CONNECT_RELAYS = ["wss://relay.nsec.app", "wss://ephemeral.snowflare.cc"];
const CLIENT_METADATA = { name: "Tentacle" };

async function pubkeyFromSigner(signer: BunkerSigner): Promise<string> {
  const pubkey = validPubkey(await signer.getPublicKey());
  await Promise.race([
    signer.logout().catch(() => {}),
    new Promise<void>((resolve) => scheduleTimeout(resolve, 2000)),
  ]);
  await signer.close().catch(() => {});
  return pubkey;
}

export async function loginWithBunker(
  input: string,
  onAuth?: (url: string) => void,
): Promise<string> {
  const value = input.trim();
  if (!value.startsWith("bunker://")) throw new LoginError("invalid");
  const pointer = await parseBunkerInput(value).catch(() => null);
  if (!pointer) throw new LoginError("invalid");
  const signer = BunkerSigner.fromBunker(generateSecretKey(), pointer, { onauth: onAuth });
  try {
    await signer.sendRequest("connect", [
      pointer.pubkey,
      pointer.secret ?? "",
      "get_public_key",
      JSON.stringify(CLIENT_METADATA),
    ]);
  } catch (error) {
    await signer.close().catch(() => {});
    throw new LoginError(loginErrorKind(error));
  }
  return pubkeyFromSigner(signer);
}

export interface NostrConnectLogin {
  uri: string;
  promise: Promise<string>;
  cancel: () => void;
}

export function startNostrConnect(onAuth?: (url: string) => void): NostrConnectLogin {
  const secretKey = generateSecretKey();
  const uri = createNostrConnectURI({
    clientPubkey: getPublicKey(secretKey),
    relays: CONNECT_RELAYS,
    secret: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
    perms: ["get_public_key"],
    ...CLIENT_METADATA,
  });
  const abort = new AbortController();
  const promise = BunkerSigner.fromURI(secretKey, uri, { onauth: onAuth }, abort.signal)
    .then(pubkeyFromSigner)
    .catch((error: unknown) => {
      throw new LoginError(loginErrorKind(error));
    });
  return { uri, promise, cancel: () => abort.abort() };
}
