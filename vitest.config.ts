import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.json" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          APP_URL: "https://couchlist.test",
          ALLOWED_EMAILS: "owner@example.com, Second@Example.com",
          BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-0123456789",
          GOOGLE_CLIENT_ID: "test-client-id",
          GOOGLE_CLIENT_SECRET: "test-client-secret",
          TMDB_TOKEN: "test-tmdb-token",
        },
      },
    }),
  ],
}));
