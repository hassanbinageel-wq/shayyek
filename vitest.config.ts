import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        main: "./src/worker/index.ts",
        miniflare: {
          compatibilityDate: "2026-08-20",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: ["DB"],
          r2Buckets: ["MEDIA"],
          bindings: {
            TEST_MIGRATIONS: migrations,
            INSTAGRAM_APP_ID: "1234567890",
            INSTAGRAM_APP_SECRET: "test_app_secret",
            FACEBOOK_APP_ID: "9999999999",
            FACEBOOK_APP_SECRET: "test_fb_secret",
            META_WEBHOOK_VERIFY_TOKEN: "test_verify_token",
            TOKEN_ENC_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY", // 32 bytes, test only
            PASSWORD_PEPPER: "test_pepper",
            SETUP_TOKEN: "test_setup_token_123456",
            PBKDF2_ITERATIONS: "1000",
            META_API_VERSION: "v26.0",
            PUBLIC_BASE_URL: "https://hsn.example.workers.dev",
            ALLOWED_APP_ORIGINS: "https://localhost,capacitor://localhost",
            APP_VERSION: "1.0.0-test",
            APP_DEEP_LINK: "sa.shayyek.app://oauth-done",
            SALLA_CLIENT_ID: "salla_test_client",
            SALLA_CLIENT_SECRET: "salla_test_secret",
            SALLA_WEBHOOK_SECRET: "salla_webhook_secret_test",
            RESEND_API_KEY: "re_test_key",
            MOYASAR_SECRET_KEY: "sk_test_moyasar",
          },
        },
      }),
    ],
    test: {
      // `npm run test:scale` runs only the slow big-post checks (test/*.scale.ts).
      include: process.env.SCALE ? ["test/**/*.scale.ts"] : ["test/**/*.test.ts"],
      setupFiles: ["./test/setup.ts"],
      // Each test boots the Workers runtime with D1 and runs whole request flows; shared CI runners are slower
      // than a laptop, so the 5 s default cut off tests that were passing.
      testTimeout: 30_000,
    },
  };
});
