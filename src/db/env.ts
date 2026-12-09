// Loads .env.local for CLI scripts (Next.js loads it on its own for the app).
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    // file is optional
  }
}
