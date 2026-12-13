import { expect, test } from 'vitest';
import type { HostLookup } from '../net/public-address.js';
import { destinationAddressAllowed, resolveDestinationHost } from './destination-address.js';

const answering =
  (...addresses: string[]): HostLookup =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

test('public and office-network addresses are allowed destinations', () => {
  for (const address of ['8.8.8.8', '10.0.0.5', '192.168.1.20', '172.16.0.9', 'fd12:3456::1']) {
    expect(destinationAddressAllowed(address, { allowLocal: false })).toBe(true);
  }
});

test('loopback is refused unless the local switch allows it', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    expect(destinationAddressAllowed(address, { allowLocal: false })).toBe(false);
    expect(destinationAddressAllowed(address, { allowLocal: true })).toBe(true);
  }
});

test('link-local and cloud metadata addresses are refused even with the local switch on', () => {
  const metadata = [
    '169.254.169.254',
    '169.254.0.1',
    '::ffff:169.254.169.254',
    'fe80::1',
    '100.100.100.200',
    'fd00:ec2::254',
    '0.0.0.0',
    '::',
    '224.0.0.1',
    '255.255.255.255',
    '::a9fe:a9fe',
    '::7f00:1',
  ];
  for (const address of metadata) {
    expect(destinationAddressAllowed(address, { allowLocal: true })).toBe(false);
  }
});

test('a host name is pinned to the address it resolved to', async () => {
  const pinned = await resolveDestinationHost('nas.office.test', {
    allowLocal: false,
    lookup: answering('192.168.1.20'),
  });
  expect(pinned).toEqual({ address: '192.168.1.20', family: 4 });
});

test('a host with any refused answer is refused with address_not_allowed', async () => {
  await expect(
    resolveDestinationHost('mixed.office.test', {
      allowLocal: false,
      lookup: answering('192.168.1.20', '127.0.0.1'),
    }),
  ).rejects.toMatchObject({ code: 'address_not_allowed' });
});

test('an address literal is checked like a name', async () => {
  await expect(
    resolveDestinationHost('169.254.169.254', { allowLocal: true }),
  ).rejects.toMatchObject({ code: 'address_not_allowed' });
  await expect(resolveDestinationHost('[::1]', { allowLocal: false })).rejects.toMatchObject({
    code: 'address_not_allowed',
  });
  await expect(resolveDestinationHost('127.0.0.1', { allowLocal: true })).resolves.toEqual({
    address: '127.0.0.1',
    family: 4,
  });
});

test('a name that does not resolve is not_reachable', async () => {
  const failing: HostLookup = async () => {
    throw Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.test'), { code: 'ENOTFOUND' });
  };
  await expect(
    resolveDestinationHost('nowhere.test', { allowLocal: false, lookup: failing }),
  ).rejects.toMatchObject({ code: 'not_reachable' });
});
