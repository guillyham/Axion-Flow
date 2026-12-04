// Client configuration contains placeholders only. It never reads the signed-in person's keys.
export const mcpToolNames = [
  'search_tasks',
  'get_task',
  'task_history',
  'task_comments',
  'list_boards',
  'list_projects',
  'list_people',
] as const;
export const codexMcpHttp = `[mcp_servers.axion_flow]
url = "https://sua-url/api/v1/mcp"
env_http_headers = { "App-Key" = "RR_MCP_APP_KEY", "User-Token" = "RR_MCP_USER_TOKEN" }`;
export const claudeMcpHttp = JSON.stringify(
  {
    mcpServers: {
      axion_flow: {
        type: 'http',
        url: 'https://sua-url/api/v1/mcp',
        headers: { 'App-Key': '${RR_MCP_APP_KEY}', 'User-Token': '${RR_MCP_USER_TOKEN}' },
      },
    },
  },
  null,
  2,
);
export const codexMcpStdio = `[mcp_servers.axion_flow]
command = "node"
args = ["--import", "file:///caminho/axion-flow/node_modules/tsx/dist/loader.mjs", "/caminho/axion-flow/apps/mcp/src/stdio.ts"]
env_vars = ["RR_MCP_API_URL", "RR_MCP_APP_KEY", "RR_MCP_USER_TOKEN"]`;
export const claudeMcpStdio = JSON.stringify(
  {
    mcpServers: {
      axion_flow: {
        type: 'stdio',
        command: 'node',
        args: [
          '--import',
          'file:///caminho/axion-flow/node_modules/tsx/dist/loader.mjs',
          '/caminho/axion-flow/apps/mcp/src/stdio.ts',
        ],
        env: {
          RR_MCP_API_URL: '${RR_MCP_API_URL}',
          RR_MCP_APP_KEY: '${RR_MCP_APP_KEY}',
          RR_MCP_USER_TOKEN: '${RR_MCP_USER_TOKEN}',
        },
      },
    },
  },
  null,
  2,
);
