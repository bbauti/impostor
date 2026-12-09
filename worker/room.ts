import { DurableObject } from 'cloudflare:workers'
import { getRandomWordWithCategory } from '../app/data/words'
import { ROLE_REVEAL_DURATION } from '../app/utils/constants'
import type { ChatMessage } from '../app/types/chat'
import type {
  ClientRoomInfo,
  GamePhase,
  GameResult,
  GameSettings,
  Player,
  PlayerStatus,
  PublicRoomListItem
} from '../app/types/game'
import { checkWinner, cleanText, minPlayersFor, PLAYER_ID_RE, selectImpostors, tallyVotes } from './logic'

interface Member {
  id: string
  name: string
  token: string
  ready: boolean
  joinedAt: number
}

interface Game {
  word: string
  category: string
  impostorIds: string[]
  players: string[]
  alive: string[]
  votes: Record<string, string>
  voteRound: number
  revealEndsAt: number
  timeStarted: number | null
  result: { winner: GameResult; secretWord: string; impostorIds: string[] } | null
}

interface State {
  id: string
  creatorId: string
  isPublic: boolean
  settings: GameSettings
  createdAt: number
  phase: GamePhase
  members: Record<string, Member>
  game: Game | null
  emptySince: number | null
}

const EMPTY_GRACE_MS = 10 * 60_000
const ENDED_GRACE_MS = 60_000
// Catches rooms whose sockets died without a close event (deploys, crashes).
const HEARTBEAT_MS = 10 * 60_000
const CHAT_LIMIT = 100
const CHAT_COOLDOWN_MS = 700

// One instance per room. Every mutation is written to storage before any message
// goes out, so deploys and hibernation only cost clients a reconnect.
export class Room extends DurableObject<Env> {
  private s: State | null
  private lastChat = new Map<string, number>()
  private lastLobby: string | undefined
  private alarmAt: number | undefined

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.s = ctx.storage.kv.get<State>('state') ?? null
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  create(id: string, creatorId: string, settings: GameSettings, isPublic: boolean): boolean {
    if (this.s) return false
    const now = Date.now()
    this.s = {
      id,
      creatorId,
      isPublic,
      settings,
      createdAt: now,
      phase: 'waiting',
      members: {},
      game: null,
      emptySince: now
    }
    this.ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT, player_name TEXT, content TEXT, created_at INTEGER)'
    )
    this.save()
    return true
  }

  info() {
    return this.s && { roomId: this.s.id, settings: this.s.settings }
  }

  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    const url = new URL(req.url)
    const id = url.searchParams.get('player') ?? ''
    const token = url.searchParams.get('token') ?? ''
    const name = cleanText(url.searchParams.get('name'), 20)
    const { 0: client, 1: server } = new WebSocketPair()
    const reject = (code: number, message: string) => {
      server.accept()
      server.send(JSON.stringify({ type: 'ERROR', payload: { message, fatal: true } }))
      server.close(code, message)
      return new Response(null, { status: 101, webSocket: client })
    }

    const s = this.s
    if (!s) return reject(4404, 'La sala no existe o ha expirado')
    if (!PLAYER_ID_RE.test(id) || token.length < 16 || token.length > 128 || !name) {
      return reject(4400, 'Datos de conexión inválidos')
    }
    const member = s.members[id]
    if (member && member.token !== token) return reject(4403, 'Ese jugador ya está en la sala')
    const online = this.online()
    if (s.phase === 'waiting' && !online.has(id) && online.size >= s.settings.maxPlayers) {
      return reject(4409, 'La sala está llena')
    }

    for (const old of this.ctx.getWebSockets(id)) old.close(4001, 'Conectado desde otra pestaña')
    s.members[id] = {
      id,
      token,
      name,
      ready: member?.ready ?? false,
      joinedAt: member?.joinedAt ?? Date.now()
    }
    s.emptySince = null
    this.save()
    this.ctx.acceptWebSocket(server, [id])
    server.serializeAttachment({ id })

    this.send(server, 'STATE', this.snapshot(id))
    this.broadcast('ROOM_UPDATE', { room: this.view() }, server)
    this.syncLobby()
    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const s = this.s
    const id = this.playerOf(ws)
    if (!s || !id || typeof raw !== 'string' || raw.length > 2048) return
    let msg: { t?: string; target?: unknown; text?: unknown }
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const g = s.game
    const fail = (message: string) => this.send(ws, 'ERROR', { message })

    switch (msg.t) {
      case 'ready':
        if (s.phase !== 'waiting' || !s.members[id]) return
        s.members[id].ready = true
        this.save()
        return this.broadcast('ROOM_UPDATE', { room: this.view() })

      case 'start':
        return this.start(id, fail)

      case 'callVote':
        if (s.phase !== 'discussion' || !g?.alive.includes(id)) return
        s.phase = 'voting'
        g.votes = {}
        g.voteRound++
        this.save()
        return this.broadcast('PHASE_CHANGE', { phase: 'voting', voteRound: g.voteRound })

      case 'vote': {
        const target = typeof msg.target === 'string' ? msg.target : ''
        if (s.phase !== 'voting' || !g?.alive.includes(id)) return
        if (target && (target === id || !g.alive.includes(target))) return fail('Voto inválido')
        g.votes[id] = target
        this.save()
        this.broadcast('VOTE_UPDATE', { votes: g.votes, voterId: id, targetId: target || null })
        return this.tallyIfDone()
      }

      case 'chat': {
        const content = cleanText(msg.text, 500)
        const now = Date.now()
        if (!content || !s.members[id]) return
        if (now - (this.lastChat.get(id) ?? 0) < CHAT_COOLDOWN_MS) {
          return fail('Espera un segundo antes de enviar otro mensaje')
        }
        this.lastChat.set(id, now)
        const playerName = s.members[id].name
        const sql = this.ctx.storage.sql
        const row = sql
          .exec<{ id: number }>(
            'INSERT INTO chat (player_id, player_name, content, created_at) VALUES (?, ?, ?, ?) RETURNING id',
            id,
            playerName,
            content,
            now
          )
          .one()
        sql.exec('DELETE FROM chat WHERE id <= ?', row.id - CHAT_LIMIT)
        const message: ChatMessage = {
          id: String(row.id),
          roomId: s.id,
          playerId: id,
          playerName,
          content,
          createdAt: new Date(now).toISOString()
        }
        return this.broadcast('CHAT_MESSAGE', message)
      }

      case 'leave':
        if (s.phase === 'waiting') {
          delete s.members[id]
          this.save()
        }
        ws.close(1000, 'left')
        return this.left(ws)
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason)
    } catch {
      // Already closed or a reserved code.
    }
    this.left(ws)
  }

  override webSocketError(ws: WebSocket) {
    this.left(ws)
  }

  override async alarm() {
    const s = this.s
    if (!s) return
    const now = Date.now()
    if (s.phase === 'role_reveal' && now >= s.game!.revealEndsAt) {
      s.phase = 'discussion'
      s.game!.timeStarted = now
      this.save()
      this.broadcast('PHASE_CHANGE', { phase: 'discussion' })
      this.broadcast('ROOM_UPDATE', { room: this.view() })
    }
    if (this.online().size === 0) {
      s.emptySince ??= now
      if (now >= s.emptySince + this.grace()) return this.destroy()
      this.save()
    }
    this.lastLobby = undefined
    this.syncLobby()
    this.schedule()
  }

  private start(id: string, fail: (message: string) => void) {
    const s = this.s!
    if (s.phase !== 'waiting') return
    const room = this.view()
    if (room.hostId !== id) return fail('Solo el anfitrión puede iniciar el juego')
    if (!room.players.every((p) => p.isHost || p.status === 'ready')) {
      return fail('Todos los jugadores deben estar listos')
    }
    const needed = minPlayersFor(s.settings.impostorCount)
    if (room.players.length < needed) return fail(`Se necesitan al menos ${needed} jugadores`)

    const ids = room.players.map((p) => p.id)
    const { word, categoryName } = getRandomWordWithCategory(s.settings.categories)
    s.game = {
      word,
      category: categoryName,
      impostorIds: selectImpostors(ids, s.settings.impostorCount),
      players: ids,
      alive: ids,
      votes: {},
      voteRound: 0,
      revealEndsAt: Date.now() + ROLE_REVEAL_DURATION,
      timeStarted: null,
      result: null
    }
    s.phase = 'role_reveal'
    this.save()
    for (const pid of ids) this.toPlayer(pid, 'ROLE_ASSIGNED', this.roleOf(pid))
    this.broadcast('PHASE_CHANGE', { phase: 'role_reveal' })
    this.broadcast('ROOM_UPDATE', { room: this.view() })
    this.syncLobby()
  }

  // Waits only for players who are connected, so one dropped phone can't stall the round.
  private tallyIfDone(except?: WebSocket) {
    const s = this.s!
    const g = s.game!
    if (s.phase !== 'voting') return
    const online = this.online(except)
    const voters = g.alive.filter((pid) => online.has(pid))
    if (!voters.length || !voters.every((pid) => pid in g.votes)) return

    const result = tallyVotes(g.votes)
    const wasImpostor = !!result.eliminatedId && g.impostorIds.includes(result.eliminatedId)
    if (result.eliminatedId) g.alive = g.alive.filter((pid) => pid !== result.eliminatedId)
    const winner = result.eliminatedId ? checkWinner(g.alive, g.impostorIds) : null
    g.votes = {}
    if (winner) {
      s.phase = 'ended'
      g.result = { winner, secretWord: g.word, impostorIds: g.impostorIds }
      this.ctx.storage.sql.exec('DELETE FROM chat')
    } else {
      s.phase = 'discussion'
    }
    this.save()

    this.broadcast('VOTE_RESULTS', { ...result, wasImpostor, revote: false, voteRound: g.voteRound })
    if (winner) this.broadcast('GAME_OVER', g.result)
    else this.broadcast('PHASE_CHANGE', { phase: 'discussion' })
    this.broadcast('ROOM_UPDATE', { room: this.view(except) }, except)
  }

  private left(ws: WebSocket) {
    const s = this.s
    if (!s) return
    this.tallyIfDone(ws)
    if (this.online(ws).size === 0) {
      s.emptySince ??= Date.now()
      this.save()
    }
    this.broadcast('ROOM_UPDATE', { room: this.view(ws) }, ws)
    this.syncLobby(ws)
  }

  private async destroy() {
    const s = this.s!
    this.s = null
    if (s.isPublic) await this.env.LOBBY.getByName('lobby').put(s.id, null)
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  private save() {
    this.ctx.storage.kv.put('state', this.s)
    this.schedule()
  }

  private schedule() {
    const s = this.s!
    const now = Date.now()
    let at = now + HEARTBEAT_MS
    if (s.phase === 'role_reveal') at = Math.min(at, s.game!.revealEndsAt)
    if (s.emptySince !== null) at = Math.min(at, s.emptySince + this.grace())
    // An earlier pending alarm is enough: alarm() reschedules after running.
    if (this.alarmAt && this.alarmAt > now && this.alarmAt <= at) return
    this.alarmAt = at
    void this.ctx.storage.setAlarm(at)
  }

  private grace() {
    return this.s!.phase === 'ended' ? ENDED_GRACE_MS : EMPTY_GRACE_MS
  }

  private playerOf(ws: WebSocket) {
    return (ws.deserializeAttachment() as { id?: string } | null)?.id
  }

  private online(except?: WebSocket) {
    const ids = new Set<string>()
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState > WebSocket.OPEN) continue
      const id = this.playerOf(ws)
      if (id) ids.add(id)
    }
    return ids
  }

  private view(except?: WebSocket): ClientRoomInfo {
    const s = this.s!
    const g = s.game
    const online = this.online(except)
    const members = Object.values(s.members).sort((a, b) => a.joinedAt - b.joinedAt)
    const hostId = online.has(s.creatorId)
      ? s.creatorId
      : (members.find((m) => online.has(m.id))?.id ?? '')
    const players: Player[] = []
    for (const m of members) {
      let status: PlayerStatus
      if (g?.alive.includes(m.id)) status = online.has(m.id) ? 'playing' : 'disconnected'
      else if (!online.has(m.id)) continue
      else if (g) status = 'spectating'
      else status = m.ready ? 'ready' : 'waiting'
      players.push({ id: m.id, name: m.name, status, isHost: m.id === hostId })
    }
    return {
      id: s.id,
      hostId,
      players,
      settings: s.settings,
      phase: s.phase,
      timeStarted: g?.timeStarted ?? null
    }
  }

  private roleOf(id: string) {
    const g = this.s!.game
    if (!g?.players.includes(id)) return null
    const impostor = g.impostorIds.includes(id)
    // The impostor only receives the category when the host allowed it.
    const category = !impostor || this.s!.settings.showCategoryToImpostor ? g.category : null
    return { role: impostor ? 'impostor' : 'player', word: impostor ? null : g.word, category }
  }

  private snapshot(id: string) {
    const s = this.s!
    const g = s.game
    const chat = this.ctx.storage.sql
      .exec<{ id: number; player_id: string; player_name: string; content: string; created_at: number }>(
        'SELECT * FROM chat ORDER BY id'
      )
      .toArray()
      .map(
        (r): ChatMessage => ({
          id: String(r.id),
          roomId: s.id,
          playerId: r.player_id,
          playerName: r.player_name,
          content: r.content,
          createdAt: new Date(r.created_at).toISOString()
        })
      )
    return {
      room: this.view(),
      role: this.roleOf(id),
      votes: s.phase === 'voting' ? g!.votes : {},
      voteRound: g?.voteRound ?? 0,
      chat,
      gameOver: g?.result ?? null
    }
  }

  private send(ws: WebSocket, type: string, payload: unknown) {
    try {
      ws.send(JSON.stringify({ type, payload }))
    } catch {
      // Socket is closing; its close handler cleans up.
    }
  }

  private broadcast(type: string, payload: unknown, except?: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, type, payload)
  }

  private toPlayer(id: string, type: string, payload: unknown) {
    for (const ws of this.ctx.getWebSockets(id)) this.send(ws, type, payload)
  }

  private syncLobby(except?: WebSocket) {
    const s = this.s
    if (!s?.isPublic) return
    const playerCount = this.online(except).size
    const item: PublicRoomListItem | null =
      s.phase === 'waiting' && playerCount > 0
        ? {
            roomId: s.id,
            playerCount,
            maxPlayers: s.settings.maxPlayers,
            impostorCount: s.settings.impostorCount,
            categories: s.settings.categories,
            timeLimit: s.settings.timeLimit,
            createdAt: new Date(s.createdAt).toISOString()
          }
        : null
    const key = JSON.stringify(item)
    if (key === this.lastLobby) return
    this.lastLobby = key
    this.ctx.waitUntil(
      this.env.LOBBY.getByName('lobby')
        .put(s.id, item)
        .catch(() => {
          this.lastLobby = undefined
        })
    )
  }
}
