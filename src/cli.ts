#!/usr/bin/env node

import { StdioProxy, CapturedMessage } from "./proxy.js";
import { InspectServer } from "./server.js";
import type { WebSocket } from "ws";

interface CliOptions {
  port: number;
  logFile: string | null;
  command: string;
  args: string[];
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    port: 7890,
    logFile: null,
    command: "",
    args: [],
  };

  // Find the -- separator
  const separatorIdx = argv.indexOf("--");
  if (separatorIdx === -1) {
    printUsage();
    process.exit(1);
  }

  // Parse options before --
  const ourArgs = argv.slice(2, separatorIdx);
  for (let i = 0; i < ourArgs.length; i++) {
    switch (ourArgs[i]) {
      case "--port":
      case "-p":
        options.port = parseInt(ourArgs[++i], 10);
        if (isNaN(options.port)) {
          process.stderr.write("Error: Invalid port number\n");
          process.exit(1);
        }
        break;
      case "--log":
      case "-l":
        options.logFile = ourArgs[++i];
        break;
      case "--help":
      case "-h":
        printUsage();
        process.exit(0);
        break;
      default:
        process.stderr.write(`Unknown option: ${ourArgs[i]}\n`);
        printUsage();
        process.exit(1);
    }
  }

  // Parse command after --
  const cmdArgs = argv.slice(separatorIdx + 1);
  if (cmdArgs.length === 0) {
    process.stderr.write("Error: No command specified after --\n");
    printUsage();
    process.exit(1);
  }

  options.command = cmdArgs[0];
  options.args = cmdArgs.slice(1);

  return options;
}

function printUsage(): void {
  process.stderr.write(`
stdio-inspect - A Charles-like inspector for stdio communication

Usage:
  stdio-inspect [options] -- <command> [args...]

Options:
  -p, --port <port>   Web UI port (default: 7890)
  -l, --log <file>    Log messages to file
  -h, --help          Show this help

Examples:
  stdio-inspect -- npx @github/copilot-language-server@latest --acp
  stdio-inspect --port 8080 -- node my-agent.js
  stdio-inspect -l messages.log -- python agent.py

The Web UI will be available at http://localhost:<port>
`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv);

  // Set up log file if specified
  let logStream: import("node:fs").WriteStream | null = null;
  if (options.logFile) {
    const fs = await import("node:fs");
    logStream = fs.createWriteStream(options.logFile, { flags: "a" });
  }

  // Message store for new WebSocket clients
  const messages: CapturedMessage[] = [];

  // Start web server
  const server = new InspectServer(options.port);
  await server.start();

  process.stderr.write(
    `\n  ╔══════════════════════════════════════════════╗\n` +
    `  ║  stdio-inspect is running                    ║\n` +
    `  ║  Web UI: http://localhost:${String(options.port).padEnd(5)}              ║\n` +
    `  ║  Proxying: ${(options.command + " " + options.args.join(" ")).substring(0, 32).padEnd(32)} ║\n` +
    `  ╚══════════════════════════════════════════════╝\n\n`
  );

  // Start proxy
  const proxy = new StdioProxy({
    command: options.command,
    args: options.args,
    onMessage: (msg: CapturedMessage) => {
      messages.push(msg);
      server.broadcast(msg);

      if (logStream) {
        logStream.write(JSON.stringify(msg) + "\n");
      }
    },
  });

  // Provide message history to new clients
  server.onClientConnected((ws: WebSocket) => {
    for (const msg of messages) {
      ws.send(JSON.stringify({ type: "message", data: msg }));
    }
  });

  proxy.on("exit", (code: number | null, signal: string | null) => {
    process.stderr.write(
      `\n[stdio-inspect] Child process exited (code=${code}, signal=${signal})\n`
    );
    if (logStream) {
      logStream.end();
    }
    // Keep server running for a bit so user can still view messages
    setTimeout(() => {
      server.stop();
      process.exit(code ?? 1);
    }, 1000);
  });

  proxy.on("error", (err: Error) => {
    process.stderr.write(`[stdio-inspect] Error: ${err.message}\n`);
    server.stop();
    process.exit(1);
  });

  proxy.start();
}

main().catch((err) => {
  process.stderr.write(`[stdio-inspect] Fatal: ${err.message}\n`);
  process.exit(1);
});
