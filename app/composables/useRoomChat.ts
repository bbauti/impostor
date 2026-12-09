import { ref, onUnmounted } from 'vue'
import type { ChatMessage } from '~/types/chat'

const COOLDOWN_MS = 1000

// Chat history arrives with the room STATE and new messages over the game socket.
export const useRoomChat = () => {
  const messages = ref<ChatMessage[]>([])
  const canSend = ref(true)
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined

  const startCooldown = () => {
    canSend.value = false
    clearTimeout(cooldownTimer)
    cooldownTimer = setTimeout(() => (canSend.value = true), COOLDOWN_MS)
  }

  const addMessage = (message: ChatMessage) => {
    if (!messages.value.some((m) => m.id === message.id)) messages.value.push(message)
  }

  const setMessages = (list: ChatMessage[]) => {
    messages.value = list
  }

  const clearMessages = () => {
    messages.value = []
  }

  onUnmounted(() => clearTimeout(cooldownTimer))

  return { messages, canSend, startCooldown, addMessage, setMessages, clearMessages }
}
