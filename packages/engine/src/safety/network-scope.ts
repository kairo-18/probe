import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { retryNetworkFailure } from './network-retry.ts';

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
linkLocalAndMetadataAddresses.addAddress('100.100.100.200');
linkLocalAndMetadataAddresses.addAddress('fd00:ec2::254', 'ipv6');
linkLocalAndMetadataAddresses.addSubnet('fe80::', 10, 'ipv6');
linkLocalAndMetadataAddresses.addAddress('0.0.0.0');
linkLocalAndMetadataAddresses.addAddress('::', 'ipv6');

/**
 * Parses a URL and throws unless a tester may reach it.
 * With `requiredOrigin`, the URL must also stay on that origin.
 */
export async function assertUrlInScope(rawUrl: string, localOnly: boolean, requiredOrigin?: string) {
  const url = new URL(rawUrl);
  const isHttp = /^https?:$/.test(url.protocol);
  const hasCredentials = url.username || url.password;
  const leavesOrigin = requiredOrigin && url.origin !== requiredOrigin;
  if (!isHttp || hasCredentials || leavesOrigin) throw Error(LEAVES_ORIGIN);

  for (const address of await resolveAddresses(url.hostname)) assertAddressAllowed(address, localOnly);
  return url;
}

async function resolveAddresses(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return [host];
  const records = await retryNetworkFailure(true, () => lookup(host, { all: true }));
  return records.map((record) => record.address);
}

function assertAddressAllowed(address: string, localOnly: boolean) {
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
  if (linkLocalAndMetadataAddresses.check(address, family))
    throw Error('Link-local and metadata addresses are blocked');
  if (localOnly && !privateAddresses.check(address, family))
    throw Error('Local addresses only is enabled. Choose a private or loopback address.');
}
