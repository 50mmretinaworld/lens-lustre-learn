/** The two decisions of check-links, apart from the network so they can be tested (src/__tests__/linkCheckRules.test.ts). */
export type LinkState = "ok" | "broken" | "unknown";

/** Only "gone" counts as broken: many sites answer 403, 405 or 429 to a program and open fine for a person. */
export function stateFor(status: number): LinkState {
  if (status >= 200 && status < 300) return "ok";
  return status === 404 || status === 410 ? "broken" : "unknown";
}

/** False for every address that is not on the open internet: this computer, private and shared networks, cloud metadata. */
export function publicAddress(ip: string): boolean {
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(ip);
  if (v4) {
    const [a, b, c] = v4.slice(1).map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
      || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  // The open IPv6 internet is 2000::/3; leave out the ranges that wrap an IPv4 address (6to4, Teredo) and the examples.
  return /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2002:|2001:0{0,4}:|2001:0?db8:)/i.test(ip);
}
