import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import type { CapturedMessage } from "./proxy.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export class InspectServer {
  private port: number;
  private httpServer: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private clients: Set<WebSocket> = new Set();
  private connectCallbacks: Array<(ws: WebSocket) => void> = [];

  constructor(port: number) {
    this.port = port;
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.httpServer = createServer(
        (req: IncomingMessage, res: ServerResponse) => {
          this.handleRequest(req, res);
        }
      );

      this.wss = new WebSocketServer({ server: this.httpServer });

      this.wss.on("connection", (ws: WebSocket) => {
        this.clients.add(ws);

        // Notify callbacks
        for (const cb of this.connectCallbacks) {
          cb(ws);
        }

        ws.on("close", () => {
          this.clients.delete(ws);
        });

        ws.on("error", () => {
          this.clients.delete(ws);
        });
      });

      this.httpServer.on("error", (err: Error) => {
        reject(err);
      });

      this.httpServer.listen(this.port, () => {
        resolve();
      });
    });
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (req.url === "/" || req.url === "/index.html") {
      try {
        // Try to load from source ui directory first (dev), then from dist
        let html: string;
        try {
          html = readFileSync(
            join(__dirname, "..", "src", "ui", "index.html"),
            "utf-8"
          );
        } catch {
          html = readFileSync(join(__dirname, "ui", "index.html"), "utf-8");
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err) {
        res.writeHead(500);
        res.end("Failed to load UI");
      }
    } else {
      res.writeHead(404);
      res.end("Not Found");
    }
  }

  broadcast(msg: CapturedMessage): void {
    const data = JSON.stringify({ type: "message", data: msg });
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  onClientConnected(callback: (ws: WebSocket) => void): void {
    this.connectCallbacks.push(callback);
  }

  stop(): void {
    if (this.wss) {
      this.wss.close();
    }
    if (this.httpServer) {
      this.httpServer.close();
    }
  }
}
