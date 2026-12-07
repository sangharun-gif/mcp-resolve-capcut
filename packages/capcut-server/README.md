# @mcp/capcut-server

MCP server for CapCut with 8 task-oriented tools.

## Install

```bash
npm install -g @mcp/capcut-server
```

Or run without installing:

```bash
npx -y @mcp/capcut-server
```

## MCP client configuration

```json
{
  "mcpServers": {
    "capcut": {
      "command": "capcut-mcp"
    }
  }
}
```

## Requirements

- Node.js 18 or newer.
- `capcut-cli` installed and available, or set `CAPCUT_CLI`.

## Environment variables

- `CAPCUT_CLI` - path to the `capcut-cli` binary.
- `CAPCUT_TIMEOUT_MS` - CLI timeout in milliseconds, default 60000.