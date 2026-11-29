import type { Redis } from 'ioredis';
import type { LineState } from './projection.js';

const BOARD_KEY = 'board'; // one hash: field = line id, value = JSON of that line

export class BoardStore {
  constructor(private readonly redis: Redis) {}

  async getLine(lineId: string): Promise<LineState | null> {
    const raw = await this.redis.hget(BOARD_KEY, lineId);
    return raw ? (JSON.parse(raw) as LineState) : null;
  }

  async saveLine(line: LineState): Promise<void> {
    await this.redis.hset(BOARD_KEY, line.id, JSON.stringify(line));
  }

  // Replaces the whole board in one transaction (used after a snapshot).
  async replaceAll(lines: LineState[]): Promise<void> {
    const multi = this.redis.multi().del(BOARD_KEY);
    for (const line of lines) multi.hset(BOARD_KEY, line.id, JSON.stringify(line));
    await multi.exec();
  }

  async getAll(): Promise<LineState[]> {
    const all = await this.redis.hgetall(BOARD_KEY);
    return Object.values(all)
      .map(raw => JSON.parse(raw) as LineState)
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
