import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

// HTTPS нужен для камеры на iPhone: `npm run dev` открывает https://<IP-компьютера>:5173
export default defineConfig(({ command }) => ({
  base: './',
  plugins: command === 'serve' && !process.env.NO_SSL ? [basicSsl()] : [],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  build: { target: 'safari16', chunkSizeWarningLimit: 1000 },
  test: { include: ['tests/**/*.test.ts'] },
}));
