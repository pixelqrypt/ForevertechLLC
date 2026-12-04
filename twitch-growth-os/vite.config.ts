import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import type { IncomingMessage, ServerResponse } from 'node:http'

interface ProxyConfig {
  name: string
  mount: string
  origin: string
  allowedPaths: string[]
  /** Special URL per path (e.g. Twitch's /validate lives on another host). */
  override?: Record<string, string>
  /** Header that must be present when no bearer token is supplied. */
  requireClientId?: boolean
}

/**
 * Mirrors the Vercel functions under api/ so `npm run dev` speaks exactly the
 * same contract as production. Production never uses this middleware.
 */
function providerProxy(config: ProxyConfig): Plugin {
  return {
    name: `proxy-${config.name}`,
    configureServer(server) {
      server.middlewares.use(config.mount, async (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const requestPath = url.searchParams.get('path') ?? ''

        const send = (status: number, payload: unknown) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(payload))
        }

        if (!config.allowedPaths.includes(requestPath)) {
          send(400, { message: `Path not allowed: ${requestPath || '(missing)'}` })
          return
        }

        const authorization = String(req.headers.authorization ?? '')
        const clientId = String(req.headers['client-id'] ?? '')

        if (config.name === 'youtube') {
          const hasKey = url.searchParams.has('key')
          if (!hasKey && !authorization.startsWith('Bearer ')) {
            send(401, { message: 'Send an API key (?key=) or an Authorization: Bearer <token> header.' })
            return
          }
        } else {
          if (!authorization.startsWith('Bearer ')) {
            send(401, { message: 'Missing Authorization: Bearer <token> header.' })
            return
          }
          if (config.requireClientId && requestPath !== '/validate' && !clientId) {
            send(401, { message: 'Missing Client-Id header.' })
            return
          }
        }

        const target = new URL(config.override?.[requestPath] ?? config.origin + requestPath)
        url.searchParams.forEach((value, key) => {
          if (key !== 'path') target.searchParams.set(key, value)
        })

        const headers: Record<string, string> = { Accept: 'application/json' }
        if (authorization) headers.Authorization = authorization
        if (clientId) headers['Client-Id'] = clientId

        try {
          const upstream = await fetch(target, { method: req.method, headers })
          const body = await upstream.text()
          res.statusCode = upstream.status
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(body)
        } catch {
          send(502, { message: `${config.name} request failed.` })
        }
      })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    providerProxy({
      name: 'twitch',
      mount: '/api/twitch',
      origin: 'https://api.twitch.tv/helix',
      allowedPaths: ['/users', '/streams', '/videos', '/clips', '/channels', '/validate'],
      override: { '/validate': 'https://id.twitch.tv/oauth2/validate' },
      requireClientId: true,
    }),
    providerProxy({
      name: 'youtube',
      mount: '/api/youtube',
      origin: 'https://www.googleapis.com/youtube/v3',
      allowedPaths: ['/videos', '/liveBroadcasts', '/liveChatMessages', '/channels', '/search'],
    }),
  ],
  // @ffmpeg/ffmpeg builds its worker with `new URL('./worker.js', import.meta.url)`.
  // Pre-bundling would rewrite that path, so these two stay unbundled.
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  worker: {
    format: 'es',
  },
  server: {
    // Hosts allowed to reach the dev server (the cloud preview hostname is not
    // stable, so it is supplied per run rather than committed).
    allowedHosts: process.env.TGOS_ALLOWED_HOSTS
      ? process.env.TGOS_ALLOWED_HOSTS.split(',').map((host) => host.trim()).filter(Boolean)
      : undefined,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
