import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import svgr from '@svgr/rollup'
import { fileURLToPath } from 'node:url'

export default defineConfig({
    root: fileURLToPath(new URL('.', import.meta.url)),
    base: './',
    plugins: [react(), svgr({svgoConfig: {plugins: [{name: 'prefixIds', fn: () => {}}]}})],
    build: {
        outDir: '../out/react',
        emptyOutDir: true
    },
    server: {port: 7410}
})