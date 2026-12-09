<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue';
import { toast } from 'vue-sonner';
import type { RoleAssignedPayload, RoomUpdatePayload } from '~/types/websocket';
import type { ClientRoomInfo, GameOverData, PlayerStatus } from '~/types/game';
import type { ChatMessage } from '~/types/chat';
import type { OfflineSettings } from '~/composables/useOfflineGame';

// Lazy load heavy game components
const GameDiscussion = defineAsyncComponent(() => import('~/components/game/Discussion.vue'));
const GameVoting = defineAsyncComponent(() => import('~/components/game/Voting.vue'));
const GameResults = defineAsyncComponent(() => import('~/components/game/Results.vue'));

interface RoomSnapshot {
  room: ClientRoomInfo;
  role: RoleAssignedPayload | null;
  votes: Record<string, string>;
  voteRound: number;
  chat: ChatMessage[];
  gameOver: Omit<GameOverData, 'players'> | null;
}

const route = useRoute();
const roomId = (route.params.id as string).toUpperCase();

const isOfflineMode = computed(() => route.query.mode === 'offline');

useHead({
  title: computed(() => `Sala ${roomId} - Impostor`)
});
const offlineSettings = ref<OfflineSettings | null>(null);

const game = useGameServer();
const gameState = useGameState();
const session = useSession();
const soundEffects = useSoundEffects();
const roomChat = useRoomChat();
const timer = useTimer();
const sentry = useSentryLogger();

const playerName = ref('');
const joined = ref(false);
const showNamePrompt = ref(true);
const error = ref('');
const gameOverData = ref<GameOverData | null>(null);
const roomNotFound = ref(false);
const gameStartTime = ref<number | null>(null);
const lastPhaseTime = ref<number>(Date.now());
let sessionRefreshStarted = false;

onMounted(async () => {
  if (isOfflineMode.value) {
    const savedOfflineSettings = sessionStorage.getItem('offline_game_settings');
    if (savedOfflineSettings) {
      try {
        offlineSettings.value = JSON.parse(savedOfflineSettings);
        sessionStorage.removeItem('offline_game_settings');
      }
      catch {
        navigateTo('/');
      }
    }
    else navigateTo('/');
    return;
  }

  // The creator already knows the room exists; everyone else checks first.
  if (!sessionStorage.getItem(`room_creator_${roomId}`)) {
    try {
      await $fetch(`/api/rooms/${roomId}`);
    }
    catch {
      sentry.logRoom('not_found', roomId);
      roomNotFound.value = true;
      return;
    }
  }

  game.on('CONNECT', (payload: { playerId: string }) => {
    gameState.setPlayerId(payload.playerId);
    joined.value = true;
    showNamePrompt.value = false;
    session.createSession(payload.playerId, playerName.value, roomId);
    startSessionRefresh();
  });

  game.on('RECONNECT', (payload: { playerId: string }) => {
    gameState.setPlayerId(payload.playerId);
    joined.value = true;
    session.updateActivity();
    session.updateRoomId(roomId);
  });

  // Full room state on every (re)connect: restores role, votes and chat without replaying sounds.
  game.on('STATE', (snapshot: RoomSnapshot) => {
    gameState.updateRoom(snapshot.room);
    if (snapshot.role) {
      gameState.setRole(snapshot.role.role === 'impostor', snapshot.role.word, snapshot.role.category);
    }
    gameState.clearVotes();
    Object.entries(snapshot.votes).forEach(([voterId, targetId]) => gameState.setVote(voterId, targetId));
    gameState.updateVoteRound(snapshot.voteRound);
    roomChat.setMessages(snapshot.chat);
    gameOverData.value = snapshot.gameOver
      ? { ...snapshot.gameOver, players: snapshot.room.players }
      : null;
  });

  game.on('ROOM_UPDATE', (payload: RoomUpdatePayload) => {
    gameState.updateRoom(payload.room);
    sentry.metricRoomPlayerCount(roomId, payload.room.players.length);
    session.updateActivity();
  });

  game.on('ROLE_ASSIGNED', (payload: RoleAssignedPayload) => {
    sentry.logPlayer('role_assigned', gameState.currentPlayerId.value || '', { role: payload.role, roomId });
    gameState.setRole(payload.role === 'impostor', payload.word, payload.category);
  });

  game.on('PHASE_CHANGE', (payload: { phase: ClientRoomInfo['phase']; voteRound?: number }) => {
    const now = Date.now();
    sentry.logPhase(payload.phase, { roomId });
    sentry.metricPhaseChanged(payload.phase, now - lastPhaseTime.value);
    lastPhaseTime.value = now;
    gameState.updatePhase(payload.phase);

    if (payload.phase === 'role_reveal') {
      gameStartTime.value = now;
      soundEffects.play('roleReveal');
    }

    if (payload.phase === 'voting') {
      gameState.clearVotes();
      if (payload.voteRound) gameState.updateVoteRound(payload.voteRound);
      soundEffects.play('callVote');
    }
  });

  game.on('VOTE_UPDATE', (payload: { votes: Record<string, string> }) => {
    Object.entries(payload.votes).forEach(([voterId, targetId]) => gameState.setVote(voterId, targetId));
  });

  game.on('VOTE_RESULTS', () => {
    gameState.clearVotes();
  });

  game.on('GAME_OVER', (payload: Omit<GameOverData, 'players'>) => {
    const gameDuration = gameStartTime.value ? Date.now() - gameStartTime.value : 0;
    sentry.logGameAction('game_over', {
      roomId,
      winner: payload.winner,
      playerCount: gameState.players.value.length
    });
    sentry.metricGameEnded(payload.winner, gameDuration);

    gameOverData.value = { ...payload, players: gameState.players.value };
    gameState.updatePhase('ended');

    const isImpostor = payload.impostorIds.includes(gameState.currentPlayerId.value || '');
    const playerWon = (payload.winner === 'players' && !isImpostor)
      || (payload.winner === 'impostors' && isImpostor);
    soundEffects.play(playerWon ? 'victory' : 'defeat');

    roomChat.clearMessages();
    gameStartTime.value = null;
  });

  game.on('CHAT_MESSAGE', (payload: ChatMessage) => {
    roomChat.addMessage(payload);
  });

  // Fatal errors come right before the server closes the socket; the rest are toasts.
  game.on('ERROR', (payload: { message?: string; fatal?: boolean }) => {
    sentry.logError('game_error', undefined, { message: payload.message, roomId });
    const message = payload.message || 'Ocurrió un error';
    if (!payload.fatal) {
      toast.error(message);
      return;
    }
    error.value = message;
    showNamePrompt.value = true;
    joined.value = false;
  });

  // Back within the session window (reload, closed tab): rejoin with the same seat.
  const saved = session.getSession();
  if (saved?.playerName) playerName.value = saved.playerName;
  if (saved?.roomId === roomId && session.isSessionValid()) joinRoom();
});

onBeforeUnmount(() => {
  game.leaveRoom();
  gameState.reset();
  roomChat.clearMessages();

  session.updateRoomId(undefined);
});

const startSessionRefresh = () => {
  if (sessionRefreshStarted) return;
  sessionRefreshStarted = true;
  timer.setInterval(() => {
    if (joined.value && session.isSessionValid()) {
      session.refreshSession();
    }
  }, 2 * 60 * 1000);
};

const joinRoom = () => {
  const name = playerName.value.trim();

  if (!name) {
    error.value = 'Por favor ingresa tu nombre';
    return;
  }

  if (name.length > 20) {
    error.value = 'El nombre debe tener máximo 20 caracteres';
    return;
  }

  error.value = '';

  // The creator plays with the id the server issued; others keep their session id.
  const creatorId = sessionStorage.getItem(`room_creator_${roomId}`);
  game.joinRoom(roomId, name, creatorId || session.getSession()?.playerId);
  showNamePrompt.value = false;
};

const handleCallVote = () => {
  game.callVote();
};

const handleCastVote = (targetId: string | null) => {
  game.castVote(targetId);

  if (gameState.currentPlayerId.value) {
    gameState.setVote(gameState.currentPlayerId.value, targetId || '');
  }
};

const translateStatus = (status: PlayerStatus) => ({
  disconnected: 'Desconectado',
  playing: 'Jugando',
  ready: 'Listo',
  spectating: 'Espectador',
  waiting: 'Esperando'
})[status];

// Show chat only during game phases (discussion, voting, ended)
const showChat = computed(() => {
  const phase = gameState.phase.value;
  return joined.value && !isOfflineMode.value && ['discussion', 'voting', 'ended', 'waiting'].includes(phase);
});

const handleSendMessage = (content: string) => {
  if (!roomChat.canSend.value) return;
  sentry.metricChatMessageSent(roomId);
  game.sendChat(content);
  roomChat.startCooldown();
};
</script>

<template>
  <UPage>
    <!-- Chat Panel -->
    <GameChatPanel
      v-if="showChat"
      :room-id="roomId"
      :current-player-id="gameState.currentPlayerId.value || ''"
      :current-player-name="playerName"
      :messages="roomChat.messages.value"
      :can-send="roomChat.canSend.value"
      @send-message="handleSendMessage"
    />

    <!-- Offline Mode -->
    <GameOfflineGame
      v-if="isOfflineMode && offlineSettings"
      :settings="offlineSettings"
    />

    <!-- Room Not Found -->
    <div
      v-else-if="roomNotFound"
      class="flex flex-col items-center justify-center mt-4 md:mt-6"
    >
      <ProseH2 class="m-0!">
        Sala no encontrada
      </ProseH2>
      <ProseP class="text-dimmed mb-4 mt-2!">
        La sala {{ roomId }} no existe o ha expirado.
      </ProseP>
      <UButton
        variant="outline"
        @click="navigateTo('/')"
      >
        Volver al inicio
      </UButton>
    </div>

    <!-- Online Mode -->
    <template v-else>
      <!-- Name Prompt -->
      <div
        v-if="showNamePrompt"
        class="flex flex-col items-center justify-center mt-4 md:mt-6"
      >
        <ProseH2 class="m-0!">
          Ingresa tu nombre
        </ProseH2>

        <ProseP class="text-dimmed mb-4 mt-0!">
          Codigo de sala: <span class="font-mono font-bold text-muted hover:decoration-info underline decoration-transparent decoration-2 underline-offset-2 transition-all ease-in-out">{{ roomId }}</span>
        </ProseP>

        <form
          class="flex items-center gap-2"
          @submit.prevent="joinRoom"
        >
          <UInput
            v-model="playerName"
            type="text"
            placeholder="Tu nombre"
            :maxlength="20"
            :error="!!error"
            autofocus
          />

          <UButton
            type="submit"
            variant="outline"
            :disabled="!playerName.trim()"
          >
            Entrar
          </UButton>
        </form>

        <ProseP
          v-if="error"
          class="text-red-500 text-sm mt-2"
        >
          {{ error }}
        </ProseP>
      </div>

      <!-- Game Room -->
      <div
        v-else-if="joined"
        class="mt-4 md:mt-6"
      >
        <!-- Waiting Lobby -->
        <div v-if="gameState.phase.value === 'waiting'">
          <div class="max-w-4xl mx-auto">
            <div class="border border-default rounded-lg p-2 mb-4">
              <div class="flex md:flex-row flex-col justify-between">
                <div class="flex items-center">
                  <ProseH4 class="my-0 mr-2 pr-2 border-r border-default">
                    <span class="text-toned font-semibold">Sala:</span> {{ roomId }}
                  </ProseH4>
                  <ProseP class="my-0">
                    {{ gameState.players.value.length }} / {{ gameState.settings.value?.maxPlayers }} jugadores
                  </ProseP>
                </div>
                <UBadge
                  color="warning"
                  class="w-fit"
                >
                  Esperando
                </UBadge>
              </div>
            </div>

            <div class="border border-default rounded-lg p-2 pt-1 md:pt-6 md:p-6">
              <ProseH2 class="mb-2 mt-0">
                Esperando
              </ProseH2>

              <div class="space-y-4">
                <div>
                  <ProseH4 class="font-semibold text-toned mb-2 mt-0!">
                    Jugadores:
                  </ProseH4>
                  <div class="space-y-2">
                    <div
                      v-for="player in gameState.players.value"
                      :key="player.id"
                      class="flex items-center justify-between rounded-md border border-default w-full p-1"
                    >
                      <ProseP class="font-medium my-0 flex gap-2 items-center ml-1">
                        {{ player.name }}
                        <UBadge
                          v-if="player.isHost"
                          size="sm"
                          variant="soft"
                          color="success"
                        >
                          (Host)
                        </UBadge>
                        <UBadge
                          v-if="player.id === gameState.currentPlayerId.value"
                          size="sm"
                          variant="soft"
                          color="info"
                        >
                          (Tú)
                        </UBadge>
                      </ProseP>
                      <UBadge
                        variant="soft"
                        :color="player.status === 'ready' ? 'success' : 'info'"
                      >
                        {{ translateStatus(player.status) }}
                      </UBadge>
                    </div>
                  </div>
                </div>

                <div class="flex gap-2 flex-wrap">
                  <UButton
                    v-if="!gameState.isReady.value && !gameState.isHost.value"
                    @click="game.markReady()"
                  >
                    Listo
                  </UButton>

                  <UButton
                    v-if="gameState.isHost.value"
                    :disabled="!gameState.canStartGame.value"
                    color="neutral"
                    @click="game.startGame()"
                  >
                    Iniciar Juego
                  </UButton>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Role Reveal -->
        <GameRoleReveal
          v-else-if="gameState.phase.value === 'role_reveal'"
          :is-impostor="gameState.isImpostor.value"
          :secret-word="gameState.secretWord.value"
          :secret-category="gameState.secretCategory.value"
          :show-category-to-impostor="gameState.settings.value?.showCategoryToImpostor ?? false"
        />

        <!-- Discussion Phase -->
        <div
          v-else-if="gameState.phase.value === 'discussion'"
          class="rounded-lg p-6"
        >
          <GameDiscussion
            :players="gameState.players.value"
            :secret-word="gameState.secretWord.value"
            :is-impostor="gameState.isImpostor.value"
            :time-limit="gameState.settings.value?.timeLimit || 600"
            :time-started="gameState.currentRoom.value?.timeStarted ?? 0"
            :current-player-id="gameState.currentPlayerId.value || ''"
            @call-vote="handleCallVote"
          />
        </div>

        <!-- Voting Phase -->
        <div
          v-else-if="gameState.phase.value === 'voting'"
          class="rounded-lg p-6"
        >
          <GameVoting
            :players="gameState.players.value"
            :current-player-id="gameState.currentPlayerId.value || ''"
            :has-voted="gameState.myVote.value != null"
            :all-votes="gameState.votes.value"
            @cast-vote="handleCastVote"
          />
        </div>

        <!-- Game Over -->
        <GameResults
          v-else-if="gameState.phase.value === 'ended' && gameOverData"
          :game-over-data="gameOverData"
          :current-player-id="gameState.currentPlayerId.value || ''"
        />
      </div>

      <!-- Loading/Connecting -->
      <div
        v-else
        class="mt-4 md:mt-6 text-center"
      >
        <Icon
          name="lucide:loader-circle"
          class="animate-spin text-6xl"
        />
        <ProseP class="text-dimmed mt-0!">
          Conectando...
        </ProseP>
      </div>
    </template>

    <!-- Reconnection Banner -->
    <Transition name="fade">
      <div
        v-if="game.reconnecting.value"
        class="fixed top-0 left-0 right-0 bg-warning/90 text-warning-foreground py-2 px-4 text-center z-50"
      >
        <div class="flex items-center justify-center gap-2">
          <Icon
            name="lucide:loader-circle"
            class="animate-spin"
          />
          <span>Reconectando...</span>
        </div>
      </div>
    </Transition>
  </UPage>
</template>
