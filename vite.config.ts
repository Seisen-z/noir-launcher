import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 1421,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**", "**/verification/**", "**/release/**", "**/.npm-cache/**"],
    },
  },
  clearScreen: false,
  envPrefix: ["VITE_"],
});
