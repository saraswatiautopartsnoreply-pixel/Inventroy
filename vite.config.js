import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import 'dotenv/config'
import { developmentTunnelBoundaryOptions, isPublicPaymentRequest, paymentBoundaryMiddleware, paymentHostNames } from './shared/public-payment-boundary.js'

const paymentHosts = paymentHostNames(process.env)
const apiProxy = {
  target: 'http://127.0.0.1:4000',
  configure(proxy) {
    proxy.on('proxyReq', (outgoing, incoming) => {
      if (incoming.headers.host) outgoing.setHeader('host', incoming.headers.host)
    })
  },
}
function publicPaymentBoundary(boundaryOptions) {
  const attach = server => {
    server.middlewares.use(paymentBoundaryMiddleware(paymentHosts, boundaryOptions))
    server.httpServer?.prependListener('upgrade', (request, socket) => {
      if (isPublicPaymentRequest(request.headers, paymentHosts, boundaryOptions)) socket.destroy()
    })
  }
  return { name: 'public-payment-boundary', configureServer: attach, configurePreviewServer: attach }
}

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  plugins: [publicPaymentBoundary(developmentTunnelBoundaryOptions(process.env, command === 'serve' && !isPreview && process.env.NODE_ENV !== 'production')), react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['.trycloudflare.com', ...paymentHosts],
    proxy: { '/api': apiProxy, '/p/': apiProxy, '/i/': apiProxy },
  },
}))
