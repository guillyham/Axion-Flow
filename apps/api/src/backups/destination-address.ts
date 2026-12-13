// Where a backup copy may connect (backups design, "Destinations", and Review Focus 5). The host
// is resolved once through the app's one address rule (net/public-address.ts) and the copy
// connects to that pinned answer, so a second DNS lookup cannot send it elsewhere.
//
// Private ranges are allowed: a NAS on the office network is a normal destination, so the shared
// rule runs with `allowPrivate`, which on its own refuses nothing. On top of it, every answer must
// be in a range a destination can be in. Loopback (this machine) only when RR_BACKUPS_ALLOW_LOCAL
// is on, for tests and a local check; link-local and the cloud metadata addresses never, since a
// request there can read the server's own cloud credentials.
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import {
  InvalidDnsAnswerError,
  resolvePublicHost,
  systemLookup,
  type HostLookup,
  type PinnedAddress,
} from '../net/public-address.js';
import { BackupDestinationError, unreachableCodeOf } from './destination-common.js';

/** The ranges of public and office-network addresses (ipaddr.js names). */
const ALLOWED_RANGES = new Set(['unicast', 'private', 'uniqueLocal', 'carrierGradeNat']);

/**
 * Metadata services that sit inside an allowed range: Alibaba Cloud's (in carrier-grade NAT) and
 * AWS's IPv6 one (unique local). The common one, 169.254.169.254, is link-local, never allowed.
 */
const METADATA_ADDRESSES = new Set(['100.100.100.200', 'fd00:ec2::254']);

/**
 * The deprecated IPv4-compatible IPv6 form (`::a.b.c.d`, as `::7f00:1` or `::a9fe:a9fe`):
 * ipaddr.js calls it unicast, though it carries an IPv4 address that may be loopback or
 * link-local. No real destination uses it, so it is refused whatever it carries. (`::` and `::1`
 * are in it too; their own ranges refuse or allow them first.)
 */
function isIpv4Compatible(parsed: ipaddr.IPv4 | ipaddr.IPv6): boolean {
  if (parsed.kind() !== 'ipv6') return false;
  const range = parsed.range();
  if (range === 'unspecified' || range === 'loopback') return false;
  return (parsed as ipaddr.IPv6).parts.slice(0, 6).every((part) => part === 0);
}

export function destinationAddressAllowed(
  address: string,
  options: { allowLocal: boolean },
): boolean {
  if (isIP(address) === 0) return false;
  // `process` reads a mapped IPv6 form (::ffff:127.0.0.1) as the IPv4 address it carries.
  const parsed = ipaddr.process(address);
  if (METADATA_ADDRESSES.has(parsed.toString())) return false;
  if (isIpv4Compatible(parsed)) return false;
  const range = parsed.range();
  if (range === 'loopback') return options.allowLocal;
  return ALLOWED_RANGES.has(range);
}

/**
 * Resolves `host` (a name, an address, or an IPv6 address in brackets) and answers the address
 * to connect to. Refuses with `address_not_allowed` when any answer is outside the rule above, and
 * with `not_reachable` when the name does not resolve.
 */
export async function resolveDestinationHost(
  host: string,
  options: { allowLocal: boolean; lookup?: HostLookup },
): Promise<PinnedAddress> {
  const lookup = options.lookup ?? systemLookup;
  const checkedLookup: HostLookup = async (hostname) => {
    const answers = await lookup(hostname);
    for (const { address } of answers) {
      // Answers that are not addresses at all are the shared rule's to refuse.
      if (isIP(address) !== 0 && !destinationAddressAllowed(address, options)) {
        throw new BackupDestinationError(
          'address_not_allowed',
          'The destination resolves to an address backups may not be sent to',
        );
      }
    }
    return answers;
  };
  try {
    return await resolvePublicHost(host, { allowPrivate: true, lookup: checkedLookup });
  } catch (error) {
    if (error instanceof BackupDestinationError) throw error;
    if (error instanceof InvalidDnsAnswerError) {
      throw new BackupDestinationError(
        'not_reachable',
        'The destination host name has no usable address',
        { cause: error },
      );
    }
    const code = unreachableCodeOf(error);
    throw new BackupDestinationError(
      'not_reachable',
      `The destination host name could not be resolved${code === null ? '' : ` (${code})`}`,
      { cause: error },
    );
  }
}
