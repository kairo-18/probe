// Which addresses belong to the internet, and not to this Mac or the networks it is in.
import { BlockList, isIPv4, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';

/** Private, shared, link-local, for tests and documentation, multicast and reserved. */
const NOT_PUBLIC_IPV4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];
/** Within the public range: Teredo, documentation and 6to4. The first and last can lead to any IPv4 address. */
const NOT_PUBLIC_IPV6: [string, number][] = [
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
];

const reserved = new BlockList();
for (const [network, prefix] of NOT_PUBLIC_IPV4) reserved.addSubnet(network, prefix);
for (const [network, prefix] of NOT_PUBLIC_IPV6) reserved.addSubnet(network, prefix, 'ipv6');
const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string, interfaces = networkInterfaces()) {
  if (isIPv4(address)) return !reserved.check(address) && !ownNetworks(interfaces).check(address);
  return (
    isIPv6(address) &&
    publicIpv6.check(address, 'ipv6') &&
    !reserved.check(address, 'ipv6') &&
    !ownNetworks(interfaces).check(address, 'ipv6')
  );
}

/** With IPv6 the devices at home have public addresses too. Read anew each time: this Mac can change its network. */
function ownNetworks(interfaces: ReturnType<typeof networkInterfaces>) {
  const networks = new BlockList();
  for (const { cidr, family } of Object.values(interfaces).flatMap((addresses) => addresses ?? [])) {
    const [address, prefix] = cidr?.split('/') ?? [];
    if (address && prefix) networks.addSubnet(address, Number(prefix), family === 'IPv4' ? 'ipv4' : 'ipv6');
  }
  return networks;
}
