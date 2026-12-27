import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins:[react(), {
    name:'billpay-device',
    transformIndexHtml:{ order:'pre',handler:html=>html
      .replace('/src/main.tsx','/mobile/start.js')
      .replace('initial-scale=1.0','initial-scale=1.0, viewport-fit=cover')
      .replace('<title>',`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' https://billpay-sync.sliderides4.workers.dev; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'"><title>`) }
  }],
  build:{outDir:'mobile/www',emptyOutDir:true},
  publicDir:false
})
