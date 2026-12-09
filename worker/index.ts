// Production entry: game routes first, everything else goes to the Nuxt build.
import nitro from 'nitro-app'
import { handleGame } from './game'

export { Room, Lobby } from './game'

export default {
  async fetch(req, env, ctx) {
    return (await handleGame(req, env, new URL(req.url))) ?? nitro.fetch(req, env, ctx)
  }
} satisfies ExportedHandler<Env>
