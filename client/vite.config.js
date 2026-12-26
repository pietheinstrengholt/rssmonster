import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { startupAssets } from './scripts/startup-assets.js'
import { VitePWA } from 'vite-plugin-pwa'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bootstrapIconNames } from './bootstrap-icons.js'
import {
  NAVIGATION_FALLBACK_DENYLIST,
  OPTIONAL_ASSET_RUNTIME_CACHE,
  PRECACHE_GLOB_PATTERNS
} from './pwa-policy.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

const bootstrapIconsSprite = () => {
  const virtualModuleId = 'virtual:bootstrap-icons-sprite'
  const resolvedVirtualModuleId = `\0${virtualModuleId}`
  const iconsDir = resolve(__dirname, 'node_modules/bootstrap-icons/icons')

  return {
    name: 'bootstrap-icons-sprite',
    resolveId(id) {
      if (id === virtualModuleId) {
        return resolvedVirtualModuleId
      }
    },
    load(id) {
      if (id !== resolvedVirtualModuleId) {
        return null
      }

      const symbols = bootstrapIconNames.map(iconName => {
        const iconPath = resolve(iconsDir, `${iconName}.svg`)

        if (!existsSync(iconPath)) {
          throw new Error(`Missing Bootstrap icon: ${iconName}`)
        }

        const svg = readFileSync(iconPath, 'utf8')
        const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1] || '0 0 16 16'
        const body = svg
          .replace(/^[\s\S]*?<svg[^>]*>/, '')
          .replace(/<\/svg>\s*$/, '')
          .trim()

        return [iconName, viewBox, body]
      })

      // Store the wrapper once in the precache while preserving every icon's viewBox.
      return `const symbols = ${JSON.stringify(symbols)}
        export default '<svg xmlns="http://www.w3.org/2000/svg">' +
          symbols.map(([id, box, body]) => '<symbol viewBox="' + box + '" id="' + id + '">' + body + '</symbol>').join('') +
          '</svg>'`
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: loadEnv(mode, __dirname).VITE_BASE_URL || '/',
  optimizeDeps: {
    include: ['vuedraggable']
  },
  resolve: {
    alias: [{
      find: /^vue$/,
      replacement: resolve(__dirname, 'node_modules/vue/dist/vue.runtime.esm-bundler.js')
    }]
  },
  plugins: [
      vue(),
      bootstrapIconsSprite(),
      startupAssets(),
      // Compress the patched Axios distribution before Vite's normal minification.
      // Keep other chunks on Vite defaults and retain all browser adapters.
      {
        name: 'compress-axios',
        apply: 'build',
        async renderChunk(code, chunk, output) {
          if (chunk.name !== 'axios-vendor') return
          const { minify } = await import('terser')
          return minify(code, {
            module: true,
            ecma: 2020,
            compress: { passes: 3 },
            sourceMap: output.sourcemap ? { asObject: true } : false
          })
        }
      },
      VitePWA({
          devOptions: {
              enabled: false
          },
          registerType: 'prompt',
          injectRegister: 'script-defer',
          workbox: {
            // Claim on first install, but keep the current assets until the last reading tab closes.
            skipWaiting: false,
            clientsClaim: true,
            sourcemap: false,
            importScripts: ['/push-sw.js'],
            globPatterns: PRECACHE_GLOB_PATTERNS,
            cleanupOutdatedCaches: true,
            navigateFallbackDenylist: NAVIGATION_FALLBACK_DENYLIST,
            runtimeCaching: [OPTIONAL_ASSET_RUNTIME_CACHE],
          },
          // Favicons generates the manifest and all of its icon assets.
          manifest: false
        }
      )
    ],
    server: {
        port: 8080,
        watch: {
            usePolling: true
        }
    },
    build: {
      manifest: true,
      rollupOptions: {
        output: {
          // Keep the session's static dependencies available for cold offline startup.
          // Vendor chunks take precedence over their importing session.
          codeSplitting: {
            groups: [
              { name: 'vue-vendor', test: /\/node_modules\/(vue|@vue|pinia)\//, priority: 2 },
              { name: 'axios-vendor', test: /\/node_modules\/axios\//, priority: 2 },
              // Share small reading controls without hoisting their dependencies into the login page.
              {
                name: 'shell-shared',
                test: /\/src\/(components\/shared\/FeedRefreshProgress\.vue|components\/shell\/toolbarSelection\.js|config\/articleSelectionOptions\.js|composables\/useMediaQuery\.js|services\/(articleCollectionState|dialogFocus)\.js|utils\/tags\.js)/,
                includeDependenciesRecursively: false
              },
              { name: 'reading-session', test: /\/src\/store\/readingSession\.js$/ }
            ]
          }
        }
      },
      chunkSizeWarningLimit: 1000 // Optional: increase warning limit if needed
    },
  })
)
