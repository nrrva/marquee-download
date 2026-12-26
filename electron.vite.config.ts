import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const alias = { '@shared': resolve('src/shared') }

// The photo tools' engines are loaded from disk while the app runs, so they're copied whole.
const engines = {
  name: 'copy-engines',
  closeBundle() {
    mkdirSync('out/main/wasm/common', { recursive: true })
    for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(`node_modules/onnxruntime-web/dist/${file}`, `out/main/wasm/${file}`)
    // It looks for its other half by package name, which the packaged app doesn't have.
    writeFileSync('out/main/wasm/ort.node.min.mjs', readFileSync('node_modules/onnxruntime-web/dist/ort.node.min.mjs', 'utf8').replaceAll('"onnxruntime-common"', '"./common/index.js"'))
    const common = 'node_modules/onnxruntime-common/dist/esm'
    for (const file of readdirSync(common)) if (file.endsWith('.js') || file === 'package.json') copyFileSync(`${common}/${file}`, `out/main/wasm/common/${file}`)
    copyFileSync('node_modules/libraw-wasm/dist/libraw.js', 'out/main/wasm/libraw.mjs')
    copyFileSync('node_modules/libraw-wasm/dist/libraw.wasm', 'out/main/wasm/libraw.wasm')
  }
}

export default defineConfig({
  main: {
    resolve: { alias },
    plugins: [engines],
    // These run in processes of their own, so they're files of their own.
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), speechWorker: resolve('src/main/speechWorker.ts'), photoWorker: resolve('src/main/photoWorker.ts') } } }
  },
  preload: { resolve: { alias } },
  renderer: {
    resolve: { alias },
    plugins: [react(), tailwindcss()]
  }
})
