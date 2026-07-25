import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@atlas/api": fileURLToPath(
        new URL("./packages/atlas-api/src/index.ts", import.meta.url),
      ),
      "@atlas/react-renderer": fileURLToPath(
        new URL("./packages/atlas-react-renderer/src/index.ts", import.meta.url),
      ),
    },
  },
});
