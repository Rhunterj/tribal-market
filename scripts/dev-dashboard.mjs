// Starts the dashboard locally with the repo's .env loaded (DATABASE_URL, HOUSE_ID).
// Next.js refuses --env-file in NODE_OPTIONS, so the file is loaded here instead.
process.loadEnvFile(new URL("../.env", import.meta.url));
process.argv = [process.argv[0], "next", "dev", "web", "--webpack", "-p", "3000"];
await import("../node_modules/next/dist/bin/next");
