import { DurableObject } from 'cloudflare:workers'
import type { PublicRoomListItem } from '../app/types/game'

// Rooms refresh their entry on every heartbeat, so anything older is a room that died silently.
const STALE_MS = 30 * 60_000

// Single instance indexing the public rooms that are waiting for players.
export class Lobby extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)'
    )
  }

  put(id: string, item: PublicRoomListItem | null) {
    const sql = this.ctx.storage.sql
    if (!item) return void sql.exec('DELETE FROM rooms WHERE id = ?', id)
    sql.exec(
      'INSERT INTO rooms VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
      id,
      JSON.stringify(item),
      Date.parse(item.createdAt),
      Date.now()
    )
  }

  list(page: number, limit: number) {
    const sql = this.ctx.storage.sql
    sql.exec('DELETE FROM rooms WHERE updated_at < ?', Date.now() - STALE_MS)
    const total = sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM rooms').one().n
    const rooms = sql
      .exec<{ data: string }>('SELECT data FROM rooms ORDER BY created_at DESC LIMIT ? OFFSET ?', limit, (page - 1) * limit)
      .toArray()
      .map((r) => JSON.parse(r.data) as PublicRoomListItem)
    return { rooms, total }
  }
}
