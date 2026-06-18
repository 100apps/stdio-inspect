import { spawn, ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

export interface CapturedMessage {
  id: number;
  timestamp: string;
  direction: "incoming" | "outgoing"; // incoming = from parent to child (request), outgoing = from child to parent (response)
  raw: string;
  parsed: unknown | null;
  format: "jsonrpc" | "ndjson" | "raw";
}

export interface ProxyOptions {
  command: string;
  args: string[];
  onMessage: (msg: CapturedMessage) => void;
}

/**
 * MessageParser: auto-detects JSON-RPC (with Content-Length header), NDJSON, or raw data
 */
class MessageParser {
  private buffer = "";
  private messageId = 0;
  private direction: "incoming" | "outgoing";
  private onMessage: (msg: CapturedMessage) => void;
  private detectedFormat: "jsonrpc" | "ndjson" | "raw" | null = null;

  constructor(
    direction: "incoming" | "outgoing",
    onMessage: (msg: CapturedMessage) => void
  ) {
    this.direction = direction;
    this.onMessage = onMessage;
  }

  feed(data: Buffer): void {
    this.buffer += data.toString("utf-8");

    // Auto-detect format on first data
    if (this.detectedFormat === null) {
      if (this.buffer.startsWith("Content-Length:")) {
        this.detectedFormat = "jsonrpc";
      } else if (this.buffer.includes("\n")) {
        // Check if it looks like JSON lines
        const firstLine = this.buffer.split("\n")[0].trim();
        if (firstLine.startsWith("{") || firstLine.startsWith("[")) {
          this.detectedFormat = "ndjson";
        } else {
          this.detectedFormat = "raw";
        }
      } else if (this.buffer.trim().startsWith("{")) {
        // Could be ndjson without newline yet, wait for more data
        // But if buffer is getting large, treat as ndjson
        if (this.buffer.length > 1024 * 64) {
          this.detectedFormat = "ndjson";
        } else {
          return; // wait for more data
        }
      } else {
        this.detectedFormat = "raw";
      }
    }

    switch (this.detectedFormat) {
      case "jsonrpc":
        this.parseJsonRpc();
        break;
      case "ndjson":
        this.parseNdjson();
        break;
      case "raw":
        this.parseRaw();
        break;
    }
  }

  private parseJsonRpc(): void {
    while (true) {
      // Look for Content-Length header
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;

      const header = this.buffer.substring(0, headerEnd);
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        // Not a valid header, try to skip to next Content-Length
        const nextCL = this.buffer.indexOf("Content-Length:", 1);
        if (nextCL === -1) {
          // Emit as raw and clear
          this.emitMessage(this.buffer, null, "raw");
          this.buffer = "";
          break;
        }
        this.buffer = this.buffer.substring(nextCL);
        continue;
      }

      const contentLength = parseInt(match[1], 10);
      const bodyStart = headerEnd + 4; // skip \r\n\r\n
      const totalLength = bodyStart + contentLength;

      if (this.buffer.length < totalLength) break; // wait for more data

      const body = this.buffer.substring(bodyStart, totalLength);
      this.buffer = this.buffer.substring(totalLength);

      let parsed: unknown = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        // not valid json
      }

      const raw = header + "\r\n\r\n" + body;
      this.emitMessage(raw, parsed, "jsonrpc");
    }
  }

  private parseNdjson(): void {
    while (true) {
      const newlineIdx = this.buffer.indexOf("\n");
      if (newlineIdx === -1) break;

      const line = this.buffer.substring(0, newlineIdx).trim();
      this.buffer = this.buffer.substring(newlineIdx + 1);

      if (line.length === 0) continue;

      let parsed: unknown = null;
      try {
        parsed = JSON.parse(line);
      } catch {
        // not valid json
      }

      this.emitMessage(line, parsed, "ndjson");
    }
  }

  private parseRaw(): void {
    if (this.buffer.length > 0) {
      this.emitMessage(this.buffer, null, "raw");
      this.buffer = "";
    }
  }

  private emitMessage(
    raw: string,
    parsed: unknown | null,
    format: "jsonrpc" | "ndjson" | "raw"
  ): void {
    this.onMessage({
      id: ++this.messageId,
      timestamp: new Date().toISOString(),
      direction: this.direction,
      raw,
      parsed,
      format,
    });
  }

  flush(): void {
    if (this.buffer.length > 0) {
      this.emitMessage(this.buffer, null, this.detectedFormat || "raw");
      this.buffer = "";
    }
  }
}

/**
 * StdioProxy: spawns a child process and intercepts all stdio communication
 */
export class StdioProxy extends EventEmitter {
  private child: ChildProcess | null = null;
  private incomingParser: MessageParser;
  private outgoingParser: MessageParser;
  private options: ProxyOptions;

  constructor(options: ProxyOptions) {
    super();
    this.options = options;

    this.incomingParser = new MessageParser("incoming", options.onMessage);
    this.outgoingParser = new MessageParser("outgoing", options.onMessage);
  }

  start(): void {
    const { command, args } = this.options;

    this.child = spawn(command, args, {
      stdio: ["pipe", "pipe", "inherit"], // inherit stderr so agent errors show through
      env: process.env,
    });

    // Pipe parent stdin -> child stdin (capture a copy)
    process.stdin.on("data", (data: Buffer) => {
      if (this.child?.stdin?.writable) {
        this.child.stdin.write(data);
      }
      this.incomingParser.feed(data);
    });

    process.stdin.on("end", () => {
      this.child?.stdin?.end();
      this.incomingParser.flush();
    });

    // Pipe child stdout -> parent stdout (capture a copy)
    this.child.stdout?.on("data", (data: Buffer) => {
      process.stdout.write(data);
      this.outgoingParser.feed(data);
    });

    this.child.stdout?.on("end", () => {
      this.outgoingParser.flush();
    });

    // Handle child process exit
    this.child.on("exit", (code, signal) => {
      this.incomingParser.flush();
      this.outgoingParser.flush();
      this.emit("exit", code, signal);
    });

    this.child.on("error", (err) => {
      this.emit("error", err);
    });
  }

  stop(): void {
    if (this.child) {
      this.child.kill();
      this.child = null;
    }
  }
}
