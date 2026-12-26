import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const privateIps = new BlockList();
for (const [base, bits] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const)
  privateIps.addSubnet(base, bits);
privateIps.addAddress('::1', 'ipv6');
privateIps.addSubnet('fc00::', 7, 'ipv6');
const denied = new BlockList();
denied.addSubnet('169.254.0.0', 16);
denied.addAddress('100.100.100.200');
denied.addAddress('fd00:ec2::254', 'ipv6');
denied.addSubnet('fe80::', 10, 'ipv6');
denied.addAddress('0.0.0.0');
denied.addAddress('::', 'ipv6');

export async function scope(raw: string, localOnly: boolean, origin?: string) {
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (origin && url.origin !== origin))
    throw Error('Blocked outside target origin');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  for (const { address } of ips) {
    const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (denied.check(address, family)) throw Error('Link-local and metadata addresses are blocked');
    if (localOnly && !privateIps.check(address, family))
      throw Error('Local addresses only is enabled. Choose a private or loopback address.');
  }
  return url;
}

export function card(text: string) {
  const digits = text.replace(/\D/g, '');
  if (/^(4242424242424242|4111111111111111|5555555555554444|4000000000000002|378282246310005)$/.test(digits)) return false;
  return (
    digits.length >= 13 &&
    digits.length <= 19 &&
    digits.split('').reverse().reduce((sum, v, i) => {
      const d = Number(v) * ((i % 2) + 1);
      return sum + (d > 9 ? d - 9 : d);
    }, 0) %
      10 ===
      0
  );
}

export class Mask {
  values = new Set<string>();
  enabled: boolean;
  /** Disabled = the "Hide passwords and card numbers" setting is off. Credentials in headers are still removed. */
  constructor(enabled = true) {
    this.enabled = enabled;
  }
  text = (s: string) => {
    if (!this.enabled) return s.replace(/\b(authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi, '$1$2[masked]');
    for (const v of this.values)
      if (v) {
        const encoded = encodeURIComponent(v.toWellFormed());
        s = s
          .replaceAll(v, '[masked]')
          .replaceAll(encoded, '[masked]')
          .replaceAll(encoded.replaceAll('%20', '+'), '[masked]');
      }
    return s
      .replace(/\b(?:\d[ -]?){12,18}\d\b/g, (v) => (card(v) ? '[masked]' : v))
      .replace(/(password|passwd|authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi, '$1$2[masked]');
  };
  clean<T>(v: T): T {
    return JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'string' ? this.text(x) : x)));
  }
}
export function destructive(name: string, instructions: string) {
  const verb = name.match(/\b(delete|erase|destroy|remove account|close account|cancel subscription|wipe)\b/i)?.[0];
  return !!verb && !instructions.toLowerCase().includes(verb.toLowerCase());
}
/** Path of a page, with the route of apps that keep it behind "#/". */
export function pagePath(url: string) {
  const { pathname, hash } = new URL(url);
  return pathname + (/^#!?\/./.test(hash) ? hash : '');
}
/** Identity of a page: no query, no plain anchor, ID-like segments collapsed. */
export function routeKey(path: string) {
  const [, base = '', route = ''] = path.match(/^([^?#]*)(?:\?[^#]*)?(#!?\/[^?#]+)?/) ?? [];
  return (base + route)
    .replace(/\/(?:\d+|[a-f0-9-]{12,}|[a-z]+[-_]\d+)(?=\/|$)/gi, '/:id')
    .replace(/\/[A-Z0-9]+(?:[-_][A-Z0-9]+)+(?=\/|$)/g, '/:id');
}
export function untrusted(text: string) {
  const nonce = crypto.randomUUID();
  return `<untrusted-${nonce}>\n${text}\n</untrusted-${nonce}>`;
}
