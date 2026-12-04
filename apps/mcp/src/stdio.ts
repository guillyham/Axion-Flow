// Local MCP entry point. Stdout belongs exclusively to the JSON-RPC transport.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createApiReader } from './api-client.js';
import { createAxionMcpServer } from './server.js';
async function main() {
  const api = createApiReader({
    baseUrl: process.env.RR_MCP_API_URL ?? '',
    appKey: process.env.RR_MCP_APP_KEY ?? '',
    userToken: process.env.RR_MCP_USER_TOKEN ?? '',
  });
  await api.assertBot();
  const server = createAxionMcpServer(api);
  await server.connect(new StdioServerTransport());
}
main().catch(() => {
  process.stderr.write(
    'Axion Flow MCP could not start. Check the API URL and active bot credentials.\n',
  );
  process.exitCode = 1;
});
