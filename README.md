# stdio-inspect

A Charles-like inspector for stdio communication. Intercepts and visualizes stdin/stdout messages between acp-ui and agent processes in real-time.

```
acp-ui <--stdin/stdout--> stdio-inspect <--stdin/stdout--> agent process
                                |
                        Web UI (localhost:7890)
```

## Install

```bash
npm install -g stdio-inspect
```

Or use directly with npx:

```bash
npx stdio-inspect -- <command>
```

## Usage

Wrap any stdio-based agent command:

```bash
# Basic usage
stdio-inspect -- npx @github/copilot-language-server@latest --acp

# Custom port
stdio-inspect --port 8080 -- npx @agentclientprotocol/claude-agent-acp@latest

# With log file
stdio-inspect --log messages.log -- npx @google/gemini-cli@latest --experimental-acp
```

Then open `http://localhost:7890` in your browser to inspect messages.

### In acp-ui

Change the agent command from:

```
npx @github/copilot-language-server@latest --acp
```

to:

```
stdio-inspect -- npx @github/copilot-language-server@latest --acp
```

## Options

| Option | Short | Default | Description |
|--------|-------|---------|-------------|
| `--port` | `-p` | `7890` | Web UI port |
| `--log` | `-l` | - | Log messages to file (NDJSON) |
| `--help` | `-h` | - | Show help |

## Features

- **Transparent proxy** — zero interference with the original stdio communication
- **Auto protocol detection** — supports JSON-RPC (Content-Length header), NDJSON, and raw data
- **Real-time Web UI** — dark theme, WebSocket-powered live message stream
- **Message filtering** — filter by direction (incoming/outgoing), search by content
- **JSON syntax highlighting** — formatted and color-coded message display
- **Pause/Resume** — freeze the view without stopping capture
- **Log to file** — optionally write all messages to a NDJSON log file

## Web UI

![Web UI features]

- **Left panel**: Message list with direction arrows, timestamps, method names
- **Right panel**: Selected message detail with syntax-highlighted JSON
- **Toolbar**: Filter direction, search, pause/resume, clear

## How It Works

stdio-inspect sits between the parent process (acp-ui) and the child process (agent):

1. Spawns the target command as a child process
2. Pipes parent stdin → child stdin (capturing a copy)
3. Pipes child stdout → parent stdout (capturing a copy)
4. Stderr is passed through directly (also used for stdio-inspect's own output)
5. Captured messages are parsed and broadcast to Web UI via WebSocket

## Development

```bash
git clone https://github.com/anthropics/stdio-inspect.git
cd stdio-inspect
npm install
npm run build
npm link
```

## License

MIT
