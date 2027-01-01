import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // The security policy in public/_headers only allows fonts served as files.
  build: { assetsInlineLimit: 0 },
  server: {
    // Google only redirects to the exact URL you registered, so never drift to another port.
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://localhost:8787" },
  },
});
