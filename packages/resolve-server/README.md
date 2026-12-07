# @mcp/resolve-server

MCP server for DaVinci Resolve with 6 task-oriented tools.

## Install

```bash
npm install -g @mcp/resolve-server
```

Or run without installing:

```bash
npx -y @mcp/resolve-server
```

## MCP client configuration

```json
{
  "mcpServers": {
    "resolve": {
      "command": "resolve-mcp"
    }
  }
}
```

## Requirements

- Node.js 18 or newer.
- DaVinci Resolve running.
- Python with the DaVinci Resolve scripting module available.

## Environment variables

- `RESOLVE_PYTHON` - Python interpreter, default `python3`.
- `RESOLVE_BRIDGE_SCRIPT` - path to `resolve_bridge.py`, default bundled `python/resolve_bridge.py`.
- `RESOLVE_TIMEOUT_MS` - helper timeout in milliseconds, default 120000.
- `RESOLVE_SCRIPT_API` - Resolve scripting API directory.

The package includes the Python helper in `python/resolve_bridge.py`.