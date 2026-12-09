<template>
  <UModal title="Como jugar">
    <UButton
      icon="i-heroicons-information-circle"
      color="neutral"
      variant="ghost"
      size="lg"
      aria-label="Como jugar"
    />
    <template #body>
      <main>
        <ProseH3>Objetivo del juego</ProseH3>
        <ProseP>
          Impostor es un juego de deducción social donde los jugadores deben identificar quién es el impostor entre ellos.
        </ProseP>

        <ProseHr />

        <ProseH3>Roles</ProseH3>
        <ProseUl>
          <ProseLi><strong>Jugadores normales:</strong> Reciben una palabra secreta que todos comparten.</ProseLi>
          <ProseLi><strong>Impostor:</strong> No conoce la palabra secreta y debe intentar descubrirla sin ser descubierto.</ProseLi>
        </ProseUl>

        <ProseHr />

        <ProseH3>Cómo se juega</ProseH3>
        <ProseOl>
          <ProseLi><strong>Revelación de roles:</strong> Cada jugador ve su rol y palabra (si no es impostor).</ProseLi>
          <ProseLi><strong>Discusión:</strong> Los jugadores se turnan para dar pistas sobre la palabra sin revelarla directamente.</ProseLi>
          <ProseLi><strong>Votación:</strong> Después de la discusión, todos votan por quien creen que es el impostor.</ProseLi>
          <ProseLi><strong>Resultados:</strong> El jugador con más votos es eliminado y se revela si era el impostor o no.</ProseLi>
        </ProseOl>

        <ProseHr />

        <ProseH3>Consejos</ProseH3>
        <ProseUl>
          <ProseLi>Si eres jugador normal: Da pistas específicas pero no tan obvias.</ProseLi>
          <ProseLi>Si eres el impostor: Escucha atentamente y trata de imitar el comportamiento de los demás.</ProseLi>
          <ProseLi>Observa las reacciones y respuestas de todos los jugadores.</ProseLi>
        </ProseUl>
      </main>
    </template>
  </UModal>
</template>
