// Pure game rules shared by the room server and its tests.
import { categories } from '../app/data/categories.ts'
import {
  MAX_IMPOSTORS,
  MAX_PLAYERS,
  MAX_TIME_LIMIT,
  MIN_IMPOSTORS,
  MIN_PLAYERS,
  MIN_TIME_LIMIT
} from '../app/utils/constants.ts'
import type { GameResult, GameSettings } from '../app/types/game.ts'

const randomInt = (max: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % max

// Fisher-Yates with crypto randomness so impostor picks are unpredictable.
export function selectImpostors(playerIds: string[], count: number): string[] {
  const ids = [...playerIds]
  for (let i = ids.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
  }
  return ids.slice(0, count)
}

// An empty string vote means "skip".
export function tallyVotes(votes: Record<string, string>) {
  const voteCounts: Record<string, number> = {}
  let skipVotes = 0
  for (const target of Object.values(votes)) {
    if (target) voteCounts[target] = (voteCounts[target] ?? 0) + 1
    else skipVotes++
  }
  const majoritySkipped = skipVotes > Object.keys(votes).length / 2
  const max = Math.max(0, ...Object.values(voteCounts))
  const leaders = Object.keys(voteCounts).filter((id) => voteCounts[id] === max)
  const tie = leaders.length !== 1
  const eliminatedId = !tie && !majoritySkipped ? leaders[0]! : null
  return { eliminatedId, voteCounts, tie, skipVotes, majoritySkipped }
}

export function checkWinner(alive: string[], impostorIds: string[]): GameResult | null {
  const impostors = alive.filter((id) => impostorIds.includes(id)).length
  const crew = alive.length - impostors
  if (impostors === 0) return 'players'
  if (impostors >= crew) return 'impostors'
  return null
}

// Each impostor needs at least two crew members, otherwise the game starts already won.
export const minPlayersFor = (impostors: number) => Math.max(MIN_PLAYERS, impostors * 2 + 1)

const categoryIds = new Set(categories.map((c) => c.id))

export function parseSettings(body: unknown): { settings: GameSettings; isPublic: boolean } | string {
  const b = (body ?? {}) as Record<string, unknown>
  const int = (v: unknown) => (Number.isInteger(v) ? (v as number) : NaN)
  const maxPlayers = int(b.maxPlayers)
  const impostorCount = int(b.impostorCount)
  const timeLimit = int(b.timeLimit)
  const cats = Array.isArray(b.categories) ? [...new Set(b.categories)] : []

  if (!(maxPlayers >= MIN_PLAYERS && maxPlayers <= MAX_PLAYERS)) {
    return `Max players must be between ${MIN_PLAYERS} and ${MAX_PLAYERS}`
  }
  if (!(impostorCount >= MIN_IMPOSTORS && impostorCount <= MAX_IMPOSTORS)) {
    return `Impostor count must be between ${MIN_IMPOSTORS} and ${MAX_IMPOSTORS}`
  }
  if (impostorCount >= maxPlayers / 2) return 'Impostors cannot be more than 50% of players'
  if (!cats.length || !cats.every((c) => typeof c === 'string' && categoryIds.has(c))) {
    return 'At least one valid category must be selected'
  }
  if (!(timeLimit >= MIN_TIME_LIMIT * 60 && timeLimit <= MAX_TIME_LIMIT * 60)) {
    return `Time limit must be between ${MIN_TIME_LIMIT} and ${MAX_TIME_LIMIT} minutes`
  }
  return {
    settings: {
      maxPlayers,
      impostorCount,
      categories: cats as string[],
      timeLimit,
      showCategoryToImpostor: b.showCategoryToImpostor === true
    },
    isPublic: b.isPublic === true
  }
}

// No I, O, 0 or 1 so codes survive being read aloud.
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const newRoomId = () =>
  Array.from({ length: 6 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join('')

export const ROOM_ID_RE = /^[A-Z0-9_-]{4,10}$/
export const PLAYER_ID_RE = /^[\w-]{6,64}$/

// Vue escapes on render, so text is only trimmed and capped here.
export const cleanText = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
