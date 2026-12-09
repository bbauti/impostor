// Aliased in wrangler.jsonc to the Nuxt server build.
declare module 'nitro-app' {
  const handler: { fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> }
  export default handler
}
