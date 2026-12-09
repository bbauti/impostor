// Game HTTP API and WebSocket routing. Also the entry for `npm run dev:game`.
import { newRoomId, parseSettings, ROOM_ID_RE } from './logic'

export { Room } from './room'
export { Lobby } from './lobby'

const PAGE_SIZE = 10

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
const fail = (statusCode: number, message: string) => json({ statusCode, message }, statusCode)

export async function handleGame(req: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname
  if (!path.startsWith('/ws/') && !path.startsWith('/api/rooms/')) return null

  const roomId = (/^\/(?:ws|api\/rooms)\/([^/]+)$/.exec(path)?.[1] ?? '').toUpperCase()
  const isGet = req.method === 'GET'

  if (path.startsWith('/ws/')) {
    if (!ROOM_ID_RE.test(roomId)) return fail(400, 'Invalid room ID format')
    return env.ROOMS.getByName(roomId).fetch(req)
  }

  if (roomId === 'CREATE' && req.method === 'POST') {
    const parsed = parseSettings(await req.json().catch(() => null))
    if (typeof parsed === 'string') return fail(400, parsed)
    const creatorId = `creator_${crypto.randomUUID()}`
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = newRoomId()
      if (await env.ROOMS.getByName(id).create(id, creatorId, parsed.settings, parsed.isPublic)) {
        return json({ success: true, roomId: id, creatorId, settings: parsed.settings })
      }
    }
    return fail(500, 'Failed to create room')
  }

  if (roomId === 'PUBLIC' && isGet) {
    const page = Number(url.searchParams.get('page') ?? 1)
    if (!Number.isInteger(page) || page < 1 || page > 1000) return fail(400, 'Invalid page number')
    const { rooms, total } = await env.LOBBY.getByName('lobby').list(page, PAGE_SIZE)
    return json({
      success: true,
      rooms,
      pagination: { page, limit: PAGE_SIZE, total, totalPages: Math.ceil(total / PAGE_SIZE) }
    })
  }

  if (isGet) {
    if (!ROOM_ID_RE.test(roomId)) return fail(400, 'Invalid room ID format')
    const info = await env.ROOMS.getByName(roomId).info()
    return info ? json({ success: true, ...info }) : fail(404, 'Room not found')
  }

  return fail(405, 'Method not allowed')
}

export default {
  async fetch(req, env) {
    return (await handleGame(req, env, new URL(req.url))) ?? new Response('Not found', { status: 404 })
  }
} satisfies ExportedHandler<Env>
