export function pubkeyColor(pubkey: string): string {
  return "#" + pubkey.slice(0, 6);
}
