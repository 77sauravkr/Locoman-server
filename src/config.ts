function int(value: string | undefined, fallback: number) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function loadConfig(env: Record<string, string | undefined> = process.env) {
  const { MONGODB_URI: mongoUri, JWT_SECRET: jwtSecret, GEMINI_API_KEY: geminiApiKey } = env;
  if (!mongoUri || !jwtSecret || !geminiApiKey) {
    const missing = ["MONGODB_URI", "JWT_SECRET", "GEMINI_API_KEY"].filter((key) => !env[key]);
    throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  }
  if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

  return {
    port: int(env.PORT, 10000),
    isProduction: env.NODE_ENV === "production",
    mongoUri,
    jwtSecret,
    geminiApiKey: geminiApiKey.trim(),
    geminiBaseUrl: env.GEMINI_BASE_URL,
    model: env.GEMINI_MODEL || "gemini-3.8-flash",
    fallbackModel: env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite",
    modelTimeoutMs: int(env.GEMINI_TIMEOUT_MS, 20_000),
    googleClientId: env.GOOGLE_CLIENT_ID || "",
    corsOrigins: (env.CORS_ORIGIN || "").split(",").map((o) => o.trim()).filter(Boolean),
    trustProxy: int(env.TRUST_PROXY, 1),
    registerHourlyLimit: int(env.REGISTER_HOURLY_LIMIT, 20),
    userDailyLimit: int(env.USER_DAILY_LIMIT, 50),
    globalDailyLimit: int(env.GLOBAL_DAILY_LIMIT, 500),
  };
}

export type Config = ReturnType<typeof loadConfig>;

export { loadConfig };
