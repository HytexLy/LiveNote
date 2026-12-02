import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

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
    plugins: [react()],
    build: {
      rollupOptions: { input: resolve('src/renderer/index.html') },
      chunkSizeWarningLimit: 4000
    }
  }
})
