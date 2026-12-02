import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

// LiveNote's window always loads KaTeX's .woff2 fonts, so the older .woff and .ttf copies are left out.
const woff2OnlyKatex = (): Plugin => ({
  name: 'woff2-only-katex',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex(\.min)?\.css$/.test(id)) return
    return code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, '')
  }
})

export default defineConfig({
  main: {
    build: {
      // The AI and document libraries are bundled in, so shrinking them makes LiveNote smaller and quicker to start.
      minify: true,
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          whisperWorker: resolve('src/main/whisperWorker.ts')
        }
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: resolve('src/preload/index.ts'),
        // Sandboxed preload scripts must be CommonJS.
        output: { format: 'cjs', entryFileNames: 'index.cjs' }
      }
    }
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [woff2OnlyKatex(), react()],
    build: {
      rollupOptions: { input: resolve('src/renderer/index.html') },
      chunkSizeWarningLimit: 4000
    }
  }
})
