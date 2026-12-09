// End-to-end check of the game server: runs `wrangler dev` (real workerd + Durable Objects),
// plays full rounds over WebSockets and restarts the server mid-game like a deploy would.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkWinner, minPlayersFor, tallyVotes } from '../worker/logic.ts'

const PORT = 8790
const BASE = `http://127.0.0.1:${PORT}`
const persistDir = mkdtempSync(join(tmpdir(), 'impostor-test-'))
let server: ChildProcess

async function startServer() {
  server = spawn(
    'npx',
    ['wrangler', 'dev', '--env', 'dev', '--ip', '127.0.0.1', '--port', String(PORT), '--persist-to', persistDir],
    { detached: true, stdio: 'ignore' }
  )
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${BASE}/api/rooms/public`).then((r) => r.ok, () => false)) return
    await sleep(500)
  }
  throw new Error('wrangler dev did not start')
}

async function stopServer() {
  const exited = new Promise((resolve) => server.once('exit', resolve))
  process.kill(-server.pid!, 'SIGTERM')
  await exited
}

type Msg = { type: string; payload: any }

class Client {
  ws!: WebSocket
  inbox: Msg[] = []
  closed!: Promise<number>
  private wake = () => {}

  roomId: string
  id: string
  name: string
  token: string

  constructor(roomId: string, id: string, name: string, token = `token-${id}-0123456789`) {
    this.roomId = roomId
    this.id = id
    this.name = name
    this.token = token
  }

  connect() {
    const q = new URLSearchParams({ player: this.id, token: this.token, name: this.name })
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/${this.roomId}?${q}`)
    this.ws.onmessage = (e) => {
      if (e.data !== 'pong') this.inbox.push(JSON.parse(e.data as string))
      this.wake()
    }
    this.closed = new Promise((resolve) => (this.ws.onclose = (e) => resolve(e.code)))
    return this
  }

  send(t: string, data: Record<string, unknown> = {}) {
    this.ws.send(JSON.stringify({ t, ...data }))
  }

  // Resolves with the first unread message of that type matching `match`, consuming it.
  async wait(type: string, match: (payload: any) => boolean = () => true, ms = 20_000) {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      const i = this.inbox.findIndex((m) => m.type === type && match(m.payload))
      if (i >= 0) return this.inbox.splice(i, 1)[0]!.payload
      await new Promise<void>((resolve) => {
        this.wake = resolve
        setTimeout(resolve, 200)
      })
    }
    throw new Error(`${this.name}: no ${type} within ${ms} ms`)
  }
}

async function createRoom(body: Record<string, unknown> = {}) {
  const res = await fetch(`${BASE}/api/rooms/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      maxPlayers: 6,
      impostorCount: 1,
      categories: ['animals', 'fruits'],
      timeLimit: 300,
      isPublic: true,
      ...body
    })
  })
  assert.equal(res.status, 200)
  return (await res.json()) as { roomId: string; creatorId: string }
}

async function seatPlayers(roomId: string, creatorId: string) {
  const players = [
    new Client(roomId, creatorId, 'Host'),
    new Client(roomId, 'player_a_000001', 'Ana'),
    new Client(roomId, 'player_b_000002', 'Beto'),
    new Client(roomId, 'player_c_000003', 'Caro')
  ]
  for (const p of players) await p.connect().wait('STATE')
  for (const p of players.slice(1)) p.send('ready')
  await players[0]!.wait('ROOM_UPDATE', (u) => u.room.players.every((p: any) => p.isHost || p.status === 'ready'))
  return players
}

const publicRoomIds = async () =>
  ((await (await fetch(`${BASE}/api/rooms/public`)).json()) as any).rooms.map((r: any) => r.roomId)

before(startServer)
after(async () => {
  await stopServer()
  rmSync(persistDir, { recursive: true, force: true })
})

test('vote rules', () => {
  assert.equal(tallyVotes({ a: 'x', b: 'x', c: 'y' }).eliminatedId, 'x')
  assert.equal(tallyVotes({ a: 'x', b: 'y' }).tie, true)
  assert.equal(tallyVotes({ a: '', b: '', c: 'x' }).eliminatedId, null)
  assert.equal(checkWinner(['a', 'b', 'c'], ['a']), null)
  assert.equal(checkWinner(['b', 'c'], ['a']), 'players')
  assert.equal(checkWinner(['a', 'b'], ['a']), 'impostors')
  assert.equal(minPlayersFor(2), 5)
})

test('full game survives a server restart', async () => {
  const { roomId, creatorId } = await createRoom()
  const players = await seatPlayers(roomId, creatorId)
  const [host] = players as [Client, ...Client[]]
  assert.ok((await publicRoomIds()).includes(roomId))

  // A known player id with the wrong token is turned away.
  const impostor = new Client(roomId, 'player_a_000001', 'Fake', 'wrong-token-0123456789').connect()
  assert.equal((await impostor.wait('ERROR')).fatal, true)
  assert.equal(await impostor.closed, 4403)

  host.send('start')
  const roles = await Promise.all(players.map((p) => p.wait('ROLE_ASSIGNED')))
  const impostors = players.filter((_, i) => roles[i].role === 'impostor')
  assert.equal(impostors.length, 1)
  const words = new Set(roles.filter((r) => r.role === 'player').map((r) => r.word))
  assert.equal(words.size, 1)
  assert.equal(roles.find((r) => r.role === 'impostor').word, null)
  assert.ok(!(await publicRoomIds()).includes(roomId))

  players[1]!.send('chat', { text: '  hola   <b>todos</b> ' })
  assert.equal((await host.wait('CHAT_MESSAGE')).content, 'hola <b>todos</b>')

  // Restart mid role reveal: state and the pending phase alarm must survive.
  await stopServer()
  await Promise.all(players.map((p) => p.closed))
  await startServer()
  const snapshots = await Promise.all(players.map((p) => p.connect().wait('STATE')))
  snapshots.forEach((s, i) => {
    assert.deepEqual(s.role, roles[i])
    assert.equal(s.chat[0]?.content, 'hola <b>todos</b>')
  })
  await host.wait('ROOM_UPDATE', (u) => u.room.phase === 'discussion' && u.room.timeStarted > 0)

  players[2]!.send('callVote')
  await host.wait('PHASE_CHANGE', (p) => p.phase === 'voting')
  const target = impostors[0]!.id
  for (const p of players) p.send('vote', { target: p.id === target ? null : target })
  const results = await host.wait('VOTE_RESULTS')
  assert.equal(results.eliminatedId, target)
  assert.equal(results.wasImpostor, true)
  const over = await host.wait('GAME_OVER')
  assert.equal(over.winner, 'players')
  assert.deepEqual(over.impostorIds, [target])

  const late = await new Client(roomId, 'player_late_01', 'Tarde').connect().wait('STATE')
  assert.equal(late.room.phase, 'ended')
  assert.equal(late.gameOver.winner, 'players')
  for (const p of players) p.ws.close()
})

test('a dropped voter does not stall the round', async () => {
  const { roomId, creatorId } = await createRoom({ isPublic: false })
  const players = await seatPlayers(roomId, creatorId)
  const [host, a, b, c] = players as [Client, Client, Client, Client]
  host.send('start')
  await host.wait('ROOM_UPDATE', (u) => u.room.phase === 'discussion')
  a.send('callVote')
  await host.wait('PHASE_CHANGE', (p) => p.phase === 'voting')

  c.ws.close()
  const update = await host.wait('ROOM_UPDATE', (u) => u.room.players.some((p: any) => p.status === 'disconnected'))
  assert.equal(update.room.players.find((p: any) => p.id === c.id).status, 'disconnected')
  for (const p of [host, a, b]) p.send('vote', { target: null })
  assert.equal((await host.wait('VOTE_RESULTS')).majoritySkipped, true)
  await host.wait('PHASE_CHANGE', (p) => p.phase === 'discussion')

  // The dropped player gets their seat and role back.
  const back = await new Client(roomId, c.id, c.name).connect().wait('STATE')
  assert.equal(back.room.phase, 'discussion')
  assert.ok(back.role)
  for (const p of [host, a, b]) p.ws.close()
})
