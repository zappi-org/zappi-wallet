import path from 'path'
import fs from 'node:fs'
import { execSync } from 'node:child_process'
import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { build as viteBuild } from 'vite'
import { buildReleaseInfo } from './src/pwa/release-info'

function readPackageVersion(): string {
  const packageJsonPath = path.resolve(__dirname, 'package.json')
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { version?: string }
  return packageJson.version?.trim() || '0.0.0'
}

type ReleaseChannel = 'main' | 'staging' | 'nightly'

function readChannel(): ReleaseChannel {
  const raw = (process.env.VITE_ZAPPI_CHANNEL ?? 'main').trim().toLowerCase()
  if (raw === 'staging' || raw === 'nightly') return raw
  return 'main'
}

function readInviteCodes(): string[] {
  return (process.env.VITE_ZAPPI_INVITE_CODES ?? '')
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0)
}

function readGitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim() || 'unknown'
  } catch {
    return 'unknown'
  }
}

/** First 7 hex chars of the commit being built: CI's GITHUB_SHA, else git, else 'unknown'. */
function readBuildId(): string {
  const fromEnv = (process.env.GITHUB_SHA ?? '').trim().toLowerCase().slice(0, 7)
  if (/^[0-9a-f]{7}$/.test(fromEnv)) return fromEnv
  try {
    const out = execSync('git rev-parse --short=7 HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim().toLowerCase()
    return /^[0-9a-f]{7}$/.test(out) ? out : 'unknown'
  } catch {
    return 'unknown'
  }
}

function isGitDirty(): boolean {
  try {
    return execSync('git status --short', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim().length > 0
  } catch {
    return false
  }
}

// Dev-only kill switch for stale service workers. A device that once loaded a
// prod/preview build on this origin keeps that SW forever: its update check
// fetches /service-worker.js, the dev server answers with the index.html SPA
// fallback (not JS), the update fails, and the SW keeps serving the old cached
// app — fixes never reach the device. Serving a real self-destroying SW at the
// same path makes the browser's automatic update swap it in, purge caches,
// unregister, and reload clients back onto the live dev server.
const SELF_DESTROYING_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.navigate(client.url));
  })());
});
`

function devServiceWorkerKillSwitch() {
  return {
    name: 'dev-sw-kill-switch',
    apply: 'serve' as const,
    configureServer(server: { middlewares: { use: (path: string, handler: (req: unknown, res: { setHeader: (k: string, v: string) => void; end: (body: string) => void }) => void) => void } }) {
      server.middlewares.use('/service-worker.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.setHeader('Cache-Control', 'no-store')
        res.end(SELF_DESTROYING_SW)
      })
    },
  }
}

// The service worker reads a push's text with its own copy of the sealing code: one script with no imports,
// because importScripts cannot load modules and must not pull in the app. Emitted as a plain asset at a fixed
// name, which the service worker imports before push-sw.js.
function pushContentPlugin() {
  return {
    name: 'zappi-push-content',
    apply: 'build' as const,
    async generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
      const result = await viteBuild({
        configFile: false,
        logLevel: 'silent',
        resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
        build: {
          write: false,
          target: 'es2020',
          minify: true,
          lib: { entry: path.resolve(__dirname, 'src/sw/push-content.ts'), name: 'ZappiPushContent', formats: ['iife'] },
        },
      })
      const output = (Array.isArray(result) ? result[0] : result) as { output: { type: string; code?: string }[] }
      const chunk = output.output.find((o) => o.type === 'chunk')
      if (!chunk?.code) throw new Error('push-content.js was not built')
      this.emitFile({ type: 'asset', fileName: 'push-content.js', source: chunk.code })
    },
  }
}

function readReleaseFlags(): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'release-flags.json'), 'utf8'))
  } catch {
    return {}
  }
}

// Publishes /release-info.json so a running client can tell whether the waiting
// build is flagged risky. Emitted as a plain asset (not precached: json is not
// in workbox globPatterns) and served no-cache via public/_headers.
function releaseInfoPlugin(version: string) {
  return {
    name: 'zappi-release-info',
    apply: 'build' as const,
    generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
      this.emitFile({
        type: 'asset',
        fileName: 'release-info.json',
        source: JSON.stringify(buildReleaseInfo(version, readReleaseFlags())),
      })
    },
  }
}

// Rollup's object form of manualChunks only claims each package's entry module, so
// React's real implementation modules stayed unclaimed and were swept into whichever
// chunk reached them first — vendor-charts. That made recharts (~110 KB gzip) a
// critical-path dependency of the entry while vendor-react built out empty. Matching
// resolved module ids claims a whole package, so React lands in vendor-react and
// recharts is reachable only from the lazy Analytics chunk.
// Deps are listed explicitly because the object form used to absorb them transitively.
const VENDOR_CHUNKS: ReadonlyArray<readonly [string, RegExp]> = [
  // use-sync-external-store is a React API shim shared by zustand (eager) and recharts
  // (lazy); left unclaimed Rollup folds it into vendor-charts and the entry imports it,
  // which alone is enough to drag all of recharts back onto the critical path.
  ['vendor-react', /\/node_modules\/(?:react|react-dom|scheduler|use-sync-external-store)\//],
  ['vendor-motion', /\/node_modules\/(?:motion|framer-motion|motion-dom|motion-utils)\//],
  // cn() = twMerge(clsx(...)) is used app-wide; left unclaimed Rollup folds clsx into
  // vendor-charts, so MainApp statically imports that chunk and evaluates all of
  // recharts on unlock — the same trap as use-sync-external-store, one level down.
  ['vendor-ui', /\/node_modules\/(?:clsx|tailwind-merge)\//],
  ['vendor-charts', /\/node_modules\/recharts\//],
  // Unlock crypto and the Dexie driver are needed before first paint, but they are also
  // dependencies of the wallet SDK. Left unclaimed Rollup folds them into vendor-cashu /
  // vendor-coco, which makes the entry import those chunks and undoes the SDK deferral.
  ['vendor-crypto', /\/node_modules\/(?:@noble|@scure)\//],
  ['vendor-dexie', /\/node_modules\/dexie\//],
  ['vendor-nostr', /\/node_modules\/nostr-tools\//],
  ['vendor-cashu', /\/node_modules\/@cashu\/cashu-ts\//],
  ['vendor-coco', /\/node_modules\/@cashu\/coco-(?:core|indexeddb)\//],
]

function manualChunks(id: string): string | undefined {
  // Virtual ids (\0commonjs-proxy:…) embed the real path, so plain matching still works.
  const normalized = id.replace(/\\/g, '/')
  for (const [name, pattern] of VENDOR_CHUNKS) {
    if (pattern.test(normalized)) return name
  }
  return undefined
}

const appVersion = readPackageVersion()
const gitCommit = readGitCommit()
const appCommit = gitCommit !== 'unknown' && isGitDirty() ? `${gitCommit}-dirty` : gitCommit
const releaseChannel = readChannel()
const inviteCodes = readInviteCodes()

// Local HTTPS for PWA testing on LAN (iOS Safari requires HTTPS for service worker).
// Generate certs via: cd certs && mkcert -cert-file dev.pem -key-file dev-key.pem <hostnames>
// Falls back to HTTP if cert files are absent — CI/non-mkcert environments still work.
const certPath = path.resolve(__dirname, './certs/dev.pem')
const keyPath = path.resolve(__dirname, './certs/dev-key.pem')
const httpsConfig =
  fs.existsSync(certPath) && fs.existsSync(keyPath)
    ? {
        cert: fs.readFileSync(certPath),
        key: fs.readFileSync(keyPath),
      }
    : undefined

// ponytail: UI (React-rendering) suite is opt-in via UI_TESTS=1 — default `test` script and
// CI only see non-UI tests. Swap for vitest `projects` if the split grows past two suites.
const TEST_PATTERN = `*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}`
const UI_TEST_DIRS = [
  'src/__tests__/unit/ui/**',
  'src/__tests__/unit/screens/**',
  'src/__tests__/unit/components/**',
  'src/__tests__/unit/hooks/**',
  'src/ui/**',
]
const UI_TEST_INCLUDE = UI_TEST_DIRS.map((dir) => `${dir}/${TEST_PATTERN}`)
const runUiOnly = process.env.UI_TESTS === '1'

// `command` distinguishes the dev server from any build, which is what the dev-seed guard keys on.
export default defineConfig(({ command }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_BUILD__: JSON.stringify(readBuildId()),
    __ZAPPI_CHANNEL__: JSON.stringify(releaseChannel),
    __ZAPPI_INVITE_CODES__: JSON.stringify(inviteCodes),
  },
  server: {
    host: true,
    port: 5174,
    https: httpsConfig,
    // Tailscale serve proxies device testing traffic with a *.ts.net Host header.
    allowedHosts: ['.ts.net'],
  },
  resolve: {
    alias: {
      // Every build, not just mode=production: `vite build --mode staging` still ships a
      // static import, only the dev server keeps the real module.
      // Must precede '@': that entry matches every '@/...' specifier, and when it went
      // first the override never fired and the mnemonic shipped.
      ...(command === 'build' && {
        '@/ui/lib/dev-seed': path.resolve(__dirname, './src/ui/lib/dev-seed.prod-stub.ts'),
      }),
      '@': path.resolve(__dirname, './src'),
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/__tests__/setup.ts'],
    // include + exclude split the suites: `UI_TESTS=1` runs UI only, otherwise everything else.
    // configDefaults.exclude is spread back because setting `exclude` replaces vitest's defaults.
    include: runUiOnly ? UI_TEST_INCLUDE : [`src/**/${TEST_PATTERN}`],
    exclude: [...configDefaults.exclude, ...(runUiOnly ? [] : UI_TEST_DIRS)],
    coverage: {
      reporter: ['text', 'json', 'html'],
      // include also counts un-imported files (without it they escape coverage stats;
      // vitest 4 removed the `all` option — include-matched files report 0% even if never run)
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['node_modules/', 'src/__tests__/', '**/*.d.ts'],
      // Ratchet: floor pinned to the 2026-07-07 measured baseline — never lower, only raise.
      // A floating relative margin (-5%p) would legitimize downward drift, so it was rejected.
      // Floor = measured −2~3%p: a floor tied exactly to measured values leaves no room for
      // benign changes — adding two defensive branches would trip the gate and pressure the floor down.
      thresholds: {
        'src/core/domain/**': { lines: 91, statements: 86, branches: 79, functions: 88 },
        'src/composition/**': { lines: 55, statements: 54, branches: 40, functions: 42 },
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
  esbuild: {
    drop: ['debugger'],
    pure: ['console.log', 'console.debug', 'console.info'],
  },
  plugins: [
    devServiceWorkerKillSwitch(),
    releaseInfoPlugin(appVersion),
    pushContentPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      filename: 'service-worker.js',
      includeAssets: [
        'favicon.png',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
      ],
      manifest: {
        name: 'ZAPPI Wallet',
        short_name: 'ZAPPI',
        description: 'Non-custodial Cashu/Lightning Wallet',
        theme_color: '#F8F9FC',
        background_color: '#F8F9FC',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        id: 'zappi-wallet',
        orientation: 'portrait',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // webp is listed too: the logo and card art moved to it, and anything missing here
        // is simply absent offline rather than served stale.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff,woff2,wasm}'],
        // assets/404.html only exists for Cloudflare Pages' missing-asset 404.
        globIgnores: ['assets/404.html'],
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Kkachi push/notificationclick handlers live in public/push-sw.js. Appending
        // them here avoids switching to injectManifest (which would require porting
        // the whole workbox config into a hand-written src/sw.ts).
        importScripts: ['push-content.js', 'push-sw.js'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ],
        // Ensure the app shell is available offline
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/release-info\.json$/, /service-worker\.js$/, /workbox-(.)*\.js$/],
      }
    })
  ],
}))
