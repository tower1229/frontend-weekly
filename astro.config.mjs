import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://frontend-weekly.com',
  output: 'static',
  build: { format: 'file', inlineStylesheets: 'never' },
  // Keep both /YYYY/ and /YYYY/index.html valid. Canonical issue links still end in .html.
  trailingSlash: 'ignore',
  // Only registered files are exported via our static media endpoints.
  publicDir: './src/static',
  server: { host: '127.0.0.1' },
  devToolbar: { enabled: false },
})
