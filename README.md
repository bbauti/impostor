# Impostor - Juego de Deducción Social Online

## Resumen

**Impostor** es un juego web multijugador de deducción social en español, inspirado en juegos como Among Us y Spyfall. Los jugadores deben identificar quién es el impostor entre ellos a través de pistas sutiles y votaciones.

**URL:** https://impostor.bbauti.ar
**Idioma:** Español
**Precio:** Gratuito
**Plataforma:** Web (funciona en PC, tablet y móvil)

---

## Mecánica del Juego

### Roles
- **Jugadores normales:** Reciben una palabra secreta que todos comparten.
- **Impostor(es):** No conocen la palabra secreta y deben descubrirla sin ser descubiertos.

### Fases de Juego
1. **Revelación de roles:** Cada jugador ve su rol y palabra (si no es impostor).
2. **Discusión:** Los jugadores dan pistas sobre la palabra sin revelarla directamente.
3. **Votación:** Todos votan por quien creen que es el impostor.
4. **Resultados:** Se revela si el jugador eliminado era el impostor.

### Condiciones de Victoria
- **Jugadores ganan:** Si identifican correctamente al impostor.
- **Impostor gana:** Si no es descubierto o si adivina la palabra secreta.

---

## Características Principales

| Característica | Detalle |
|----------------|---------|
| Jugadores | 3-10 por partida |
| Impostores | 1-3 configurables |
| Duración | 5-30 minutos (configurable) |
| Salas | Privadas (con código) o públicas |
| Modo offline | Disponible para jugar sin internet |
| Registro | No requiere cuenta |

---

## Categorías de Palabras

El juego incluye 16 categorías con cientos de palabras en español:

- Animales
- Partes del cuerpo
- Verbos de acción
- Vestimenta
- Miembros de la familia
- Comida
- Frutas
- Verduras
- Habitación
- Muebles del living
- Muebles de cocina
- Trabajos/Profesiones
- Habitaciones de casa
- Escuela
- Vehículos
- **Palabras Argentinas** (categoría especial con lunfardo)

---

## Público Objetivo

- Grupos de amigos que buscan juegos para reuniones
- Familias que quieren jugar juntos
- Personas que disfrutan juegos tipo Among Us pero sin instalación
- Usuarios hispanohablantes que prefieren contenido en español
- Jugadores casuales que buscan partidas rápidas (5-15 min)

---

## Diferenciadores

1. **100% en español:** Interfaz y palabras completamente en español.
2. **Sin registro:** Juega inmediatamente sin crear cuenta.
3. **Sin descargas:** Funciona directo en el navegador.
4. **Gratuito:** Sin costos ni publicidad invasiva.
5. **Modo offline:** Permite jugar en persona pasando el dispositivo.
6. **Salas públicas:** Encuentra partidas con desconocidos.
7. **PWA:** Se puede instalar como app en el celular.

---

## Stack Técnico

- **Frontend:** Nuxt 4, Vue 3, TypeScript
- **UI:** Nuxt UI, TailwindCSS
- **Backend:** Cloudflare Durable Objects: cada sala es un objeto con su estado en SQLite y los WebSockets de sus jugadores (`worker/`)
- **Hosting:** Cloudflare Workers (`wrangler.jsonc`)
- **PWA:** Vite PWA

### Desarrollo

```bash
npm install
npm run dev      # nuxt dev + servidor del juego (wrangler) en :8787
npm test         # partida completa contra wrangler dev, con reinicio a mitad de juego
npm run preview  # build de producción servido por wrangler
npm run deploy   # build + wrangler deploy
```

El estado de cada sala se guarda en el Durable Object antes de avisar a los jugadores, así que un deploy o reinicio solo obliga a los clientes a reconectarse: al volver reciben el estado completo (fase, rol, votos y chat).

---

## Casos de Uso Ideales

- Reuniones con amigos (presencial o videollamada)
- Fiestas y eventos sociales
- Actividades de team building
- Clases o dinámicas grupales
- Tiempo de espera (ej: sala de espera, viajes)

---

## Tono de Comunicación Sugerido

El juego es:
- **Casual y divertido** (no competitivo hardcore)
- **Social** (mejor con amigos, pero funciona con desconocidos)
- **Accesible** (fácil de entender, difícil de dominar)
- **Rápido** (partidas cortas, sin compromiso largo)

Palabras clave para descripciones:
> deducción social, impostor, juego online gratis, among us alternativa,
> juego de palabras, multijugador, party game, juego en español
