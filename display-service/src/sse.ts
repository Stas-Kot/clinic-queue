import type { ServerResponse } from 'node:http';
import type { LineState } from './projection.js';

// Keeps track of connected browsers and pushes board updates to them.
export class SseHub {
  private readonly clients = new Set<ServerResponse>();

  // Registers a browser connection and sends it the full board right away.
  connect(response: ServerResponse, board: LineState[]): void {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    this.send(response, 'board', board);
    this.clients.add(response);
    response.on('close', () => this.clients.delete(response));
  }

  // One line changed: send the full state of that line (not a difference),
  // so the browser needs no logic and corrects itself with every message.
  lineChanged(line: LineState): void {
    for (const client of this.clients) this.send(client, 'line', line);
  }

  // After a resync: send the whole board again.
  boardReplaced(board: LineState[]): void {
    for (const client of this.clients) this.send(client, 'board', board);
  }

  // A comment line keeps proxies and browsers from closing an idle connection.
  heartbeat(): void {
    for (const client of this.clients) client.write(': keep-alive\n\n');
  }

  private send(response: ServerResponse, event: string, data: unknown): void {
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
