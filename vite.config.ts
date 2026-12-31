import { defineConfig } from 'vite';

export default defineConfig({
  // Caminhos relativos: o mesmo build funciona em usuario.github.io/<qualquer-repositorio>/
  base: './',
  build: {
    target: 'es2022',
    // O Three.js sozinho passa do limite padrão de aviso (500 kB antes do gzip).
    chunkSizeWarningLimit: 1000,
  },
});
