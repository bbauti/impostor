import { ref, onUnmounted } from 'vue'
import { LS_PLAYER_TOKEN } from '~/utils/constants'
import { useSentryLogger } from './useSentryLogger'

type Handler = (payload: any) => void

const PING_MS = 20_000
const MAX_BACKOFF_MS = 10_000

const newPlayerId = () => `player_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`

// Secret that proves who owns a player id; ids are public in every room update.
const playerToken = () => {
  let token = localStorage.getItem(LS_PLAYER_TOKEN)
  if (!token) {
    token = crypto.randomUUID()
    localStorage.setItem(LS_PLAYER_TOKEN, token)
  }
  return token
}

// One WebSocket per room to its Durable Object. The server sends a full STATE on every
// (re)connect, so dropped connections and deploys only cost a reconnect.
export const useGameServer = () => {
  const sentry = useSentryLogger()
  const config = useRuntimeConfig()

  const connected = ref(false)
  const connecting = ref(false)
  const reconnecting = ref(false)
  const currentPlayerId = ref<string | null>(null)
  const currentRoomId = ref<string | null>(null)

  const handlers = new Map<string, Set<Handler>>()
  const outbox: string[] = []
  let ws: WebSocket | null = null
  let playerName = ''
  let attempts = 0
  let hasConnected = false
  let stopped = true
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let pingTimer: ReturnType<typeof setInterval> | undefined
  let lastPong = 0

  const emit = (type: string, payload: unknown) => handlers.get(type)?.forEach((h) => h(payload))

  const socketUrl = () => {
    const base = (config.public.gameServer as string) || location.origin
    const url = new URL(`/ws/${currentRoomId.value}`, base)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = new URLSearchParams({
      player: currentPlayerId.value!,
      token: playerToken(),
      name: playerName
    }).toString()
    return url
  }

  const open = () => {
    clearTimeout(retryTimer)
    if (stopped || ws?.readyState === WebSocket.CONNECTING || ws?.readyState === WebSocket.OPEN) return
    connecting.value = !hasConnected
    const socket = new WebSocket(socketUrl())
    ws = socket
    // A handshake stuck on a bad network never fails by itself.
    setTimeout(() => socket.readyState === WebSocket.CONNECTING && socket.close(), 10_000)

    socket.onmessage = (event) => {
      if (event.data === 'pong') {
        lastPong = Date.now()
        return
      }
      const { type, payload } = JSON.parse(event.data)
      if (type === 'STATE') {
        attempts = 0
        lastPong = Date.now()
        connected.value = true
        connecting.value = false
        reconnecting.value = false
        emit(hasConnected ? 'RECONNECT' : 'CONNECT', {
          playerId: currentPlayerId.value,
          roomId: currentRoomId.value
        })
        if (!hasConnected) {
          sentry.logConnection('connect', { roomId: currentRoomId.value, playerId: currentPlayerId.value })
          sentry.metricConnectionEstablished()
        }
        hasConnected = true
        emit(type, payload)
        while (outbox.length && socket.readyState === WebSocket.OPEN) socket.send(outbox.shift()!)
        return
      }
      emit(type, payload)
    }

    socket.onclose = (event) => {
      if (socket !== ws) return
      ws = null
      connected.value = false
      // 4xxx codes are final answers from the server (missing room, taken seat, other tab).
      if (stopped || event.code >= 4000) {
        connecting.value = false
        reconnecting.value = false
        if (event.code >= 4000) stopped = true
        return
      }
      reconnecting.value = hasConnected
      const delay = Math.min(500 * 2 ** attempts++, MAX_BACKOFF_MS)
      sentry.metricConnectionReconnected(attempts)
      retryTimer = setTimeout(open, delay)
    }
  }

  // Drops a socket that may never fire its close event and dials again right away.
  const reconnectNow = () => {
    const old = ws
    ws = null
    old?.close()
    connected.value = false
    reconnecting.value = hasConnected
    attempts = 0
    open()
  }

  // Phones freeze sockets without closing them; a missed pong forces a reconnect.
  const heartbeat = () => {
    if (ws?.readyState !== WebSocket.OPEN) return
    if (Date.now() - lastPong > PING_MS * 2) return reconnectNow()
    ws.send('ping')
  }

  const wake = () => {
    if (stopped || document.visibilityState !== 'visible') return
    if (ws?.readyState === WebSocket.OPEN) heartbeat()
    else if (ws?.readyState !== WebSocket.CONNECTING) reconnectNow()
  }

  const joinRoom = (roomId: string, name: string, playerId?: string) => {
    leaveRoom()
    currentRoomId.value = roomId
    currentPlayerId.value = playerId || newPlayerId()
    playerName = name
    stopped = false
    hasConnected = false
    attempts = 0
    sentry.logRoom('join', roomId, { playerName: name })
    sentry.setRoomContext(roomId)
    sentry.setUser(currentPlayerId.value, name)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    pingTimer = setInterval(heartbeat, PING_MS)
    open()
  }

  const send = (t: string, data: Record<string, unknown> = {}) => {
    const msg = JSON.stringify({ t, ...data })
    if (ws?.readyState === WebSocket.OPEN && connected.value) ws.send(msg)
    else outbox.push(msg)
  }

  const leaveRoom = () => {
    if (!currentRoomId.value) return
    if (currentRoomId.value) sentry.logRoom('leave', currentRoomId.value)
    sentry.clearRoomContext()
    sentry.clearUser()
    stopped = true
    clearTimeout(retryTimer)
    clearInterval(pingTimer)
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('online', wake)
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'leave' }))
    ws?.close(1000)
    ws = null
    outbox.length = 0
    connected.value = false
    connecting.value = false
    reconnecting.value = false
    currentRoomId.value = null
  }

  const on = (type: string, handler: Handler) => {
    if (!handlers.has(type)) handlers.set(type, new Set())
    handlers.get(type)!.add(handler)
  }

  const off = (type: string, handler: Handler) => handlers.get(type)?.delete(handler)

  onUnmounted(() => {
    leaveRoom()
    handlers.clear()
  })

  return {
    connected,
    connecting,
    reconnecting,
    currentPlayerId,
    currentRoomId,
    joinRoom,
    leaveRoom,
    markReady: () => send('ready'),
    startGame: () => send('start'),
    callVote: () => send('callVote'),
    castVote: (targetId: string | null) => send('vote', { target: targetId }),
    sendChat: (text: string) => send('chat', { text }),
    on,
    off
  }
}
