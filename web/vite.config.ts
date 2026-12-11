import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";


export default defineConfig({
  publicDir: "../assets",
  plugins: [react(), tailwindcss()],
  base: '/kapri-editor/',
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["kapri-wasm"],
  },
});

/*import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/kapri-editor/',
})*/