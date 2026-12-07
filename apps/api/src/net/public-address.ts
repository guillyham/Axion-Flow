// The one rule for where the server may connect on a company's behalf (webhooks, the SMTP
// gateway): a host name is resolved once, every answer must be a public unicast address, and the
// caller connects to that pinned answer, so a second DNS lookup cannot point it elsewhere.
// Private, loopback, link-local, carrier-grade NAT and mapped IPv6 forms of them are refused,
// unless the operator allows private destinations for that feature.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export type ResolvedAddress = { address: string; family: number };
export type HostLookup = (hostname: string) => Promise<ResolvedAddress[]>;

/** The answer to an allowed host: the address to connect to, as 4 or 6. */
export type PinnedAddress = { address: string; family: 4 | 6 };

/** The destination resolved to a private or local address, and those are not allowed. */
export class AddressNotAllowedError extends Error {
  override readonly name = 'AddressNotAllowedError';
}

/** The DNS answer was empty, too long, or not addresses. */
export class InvalidDnsAnswerError extends Error {
  override readonly name = 'InvalidDnsAnswerError';
}

/** More answers than any real host has: a guard against a hostile resolver. */
const ANSWERS_MAX = 64;

export function isPublicAddress(address: string): boolean {
  return isIP(address) !== 0 && ipaddr.process(address).range() === 'unicast';
}

export const systemLookup: HostLookup = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

/**
 * Resolves `hostname` (brackets of an IPv6 literal allowed) and checks every answer. Throws
 * `AddressNotAllowedError` when one is not public and `allowPrivate` is off; lookup errors pass
 * through as they are.
 */
export async function resolvePublicHost(
  hostname: string,
  options: { allowPrivate: boolean; lookup?: HostLookup },
): Promise<PinnedAddress> {
  const bare = hostname.replace(/^\[|\]$/g, '');
  const addresses = await (options.lookup ?? systemLookup)(bare);
  if (addresses.length === 0 || addresses.length > ANSWERS_MAX) {
    throw new InvalidDnsAnswerError('The DNS answer is empty or too long');
  }
  for (const { address } of addresses) {
    if (isIP(address) === 0) throw new InvalidDnsAnswerError('The DNS answer is not an address');
    if (!options.allowPrivate && !isPublicAddress(address)) {
      throw new AddressNotAllowedError('The destination is not a public address');
    }
  }
  const first = addresses[0]!.address;
  return { address: first, family: isIP(first) as 4 | 6 };
}
