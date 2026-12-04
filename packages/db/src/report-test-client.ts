// Test-only spreadsheet-style decoding: stable millisecond display, numeric counts and native decimals.
import { Client, types } from 'pg';
export async function reportTestClient(url: string): Promise<Client> {
  const client = new Client({
    connectionString: url,
    types: {
      getTypeParser(oid: number, format?: 'text' | 'binary') {
        if (format !== 'binary' && [1082, 1083, 1114, 1184].includes(oid))
          return (value: string) => {
            if (oid === 1082 || oid === 1083) return value;
            const time = value.replace(/[+-]00(?::00)?$/, '');
            return time.includes('.')
              ? time.replace(/(\.\d{1,3})$/, (fraction) => fraction.padEnd(4, '0'))
              : time + '.000';
          };
        if (oid === 20 && format !== 'binary') return Number;
        return types.getTypeParser(oid, format);
      },
    },
  });
  await client.connect();
  return client;
}
