import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  publicDir: "public", // Ibi bituma Vite imenya neza ahantu ho gukura favicon, webmanifest n'izindi static assets
  resolve: {
    tsconfigPaths: true,
  },
});