import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { providerApiPlugin } from './src/providerApiPlugin.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), providerApiPlugin()],
});
