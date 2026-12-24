import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Proxy /api to the Blueprint backend during local dev.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/api": "http://127.0.0.1:8001",
    },
  },
});
