import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const extraAllowedHosts = (process.env.VITE_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  preview: {
    allowedHosts: [
      'overflowing-transformation-production.up.railway.app',
      'the-budget-tracker-production.up.railway.app',
      ...extraAllowedHosts,
    ],
  },
})
