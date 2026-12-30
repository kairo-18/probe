import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

export const LEAVES_ORIGIN = 'Blocked outside target origin';

const privateAddresses = new BlockList();
privateAddresses.addSubnet('127.0.0.0', 8);
privateAddresses.addSubnet('10.0.0.0', 8);
privateAddresses.addSubnet('172.16.0.0', 12);
privateAddresses.addSubnet('192.168.0.0', 16);
privateAddresses.addAddress('::1', 'ipv6');
privateAddresses.addSubnet('fc00::', 7, 'ipv6');

const linkLocalAndMetadataAddresses = new BlockList();
linkLocalAndMetadataAddresses.addSubnet('169.254.0.0', 16);
linkLocalAndMetadataAddresses.addSubnet('100.64.0.0', 10);
linkLocalAndMetadataAddresses.addAddress('fd00:ec2::254', 'ipv6');
linkLocalAndMetadataAddresses.addSubnet('fe80::', 10, 'ipv6');
linkLocalAndMetadataAddresses.addSubnet('0.0.0.0', 8);
linkLocalAndMetadataAddresses.addAddress('::', 'ipv6');
linkLocalAndMetadataAddresses.addRange('::2', '::ffff:ffff', 'ipv6');
linkLocalAndMetadataAddresses.addSubnet('64:ff9b::', 96, 'ipv6');
linkLocalAndMetadataAddresses.addSubnet('2002::', 16, 'ipv6');

/** True when `address` belongs to a loopback or RFC1918/ULA private network range. */
export function isPrivateAddress(address: string) {
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
  return privateAddresses.check(address, family);
}

/**
 * Parses a URL and throws unless a tester may reach it.
 * With `requiredOrigin`, the URL must also stay on that origin.
 * With `blockPrivate`, loopback and private ranges are refused (prevents public-to-private SSRF).
 */
export async function assertUrlInScope(
  rawUrl: string,
  localOnly: boolean,
  requiredOrigin?: string,
  blockPrivate = false,
) {
  return (await resolveScopedUrl(rawUrl, localOnly, requiredOrigin, blockPrivate)).url;
}

/** Validates a URL against network scope and returns its resolved, allowed IP addresses. */
export async function resolveScopedUrl(
  rawUrl: string,
  localOnly: boolean,
  requiredOrigin?: string,
  blockPrivate = false,
) {
  const url = new URL(rawUrl);
  const isHttp = /^https?:$/.test(url.protocol);
  const hasCredentials = url.username || url.password;
  const leavesOrigin = requiredOrigin && url.origin !== requiredOrigin;
  if (!isHttp || hasCredentials || leavesOrigin) throw Error(LEAVES_ORIGIN);

  const addresses = await resolveAddresses(url.hostname);
  for (const address of addresses) assertAddressAllowed(address, localOnly, blockPrivate);
  return { url, addresses };
}

async function resolveAddresses(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return [host];
  const records = await lookup(host, { all: true });
  return records.map((record) => record.address);
}

function assertAddressAllowed(address: string, localOnly: boolean, blockPrivate: boolean) {
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
  if (linkLocalAndMetadataAddresses.check(address, family))
    throw Error('Link-local and metadata addresses are blocked');
  if (localOnly && !privateAddresses.check(address, family))
    throw Error('Local addresses only is enabled. Choose a private or loopback address.');
  if (!localOnly && blockPrivate && privateAddresses.check(address, family))
    throw Error('Private and loopback addresses are blocked for public targets');
}
