const secretLength = 32;

export function validateEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const required = ["DATABASE_URL", "JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"];
  const missing = required.filter(
    (key) => typeof environment[key] !== "string" || !environment[key],
  );

  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  const accessSecret = environment.JWT_ACCESS_SECRET;
  const refreshSecret = environment.JWT_REFRESH_SECRET;
  if (typeof accessSecret !== "string" || typeof refreshSecret !== "string") {
    throw new Error("JWT access and refresh secrets are required");
  }
  for (const [key, secret] of [
    ["JWT_ACCESS_SECRET", accessSecret],
    ["JWT_REFRESH_SECRET", refreshSecret],
  ]) {
    if (secret.length < secretLength) {
      throw new Error(`${key} must be at least ${secretLength} characters long`);
    }
  }
  if (accessSecret === refreshSecret) {
    throw new Error("JWT access and refresh secrets must be different");
  }

  const databaseUrl = new URL(String(environment.DATABASE_URL));
  if (databaseUrl.protocol !== "postgresql:" && databaseUrl.protocol !== "postgres:") {
    throw new Error("DATABASE_URL must use PostgreSQL");
  }

  const port = Number(environment.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const nodeEnv = environment.NODE_ENV ?? "development";
  if (!["development", "test", "production"].includes(String(nodeEnv))) {
    throw new Error("NODE_ENV must be development, test, or production");
  }
  const s3Endpoint =
    typeof environment.S3_ENDPOINT === "string"
      ? environment.S3_ENDPOINT.trim()
      : "";
  const s3AccessKeyId =
    typeof environment.S3_ACCESS_KEY_ID === "string"
      ? environment.S3_ACCESS_KEY_ID.trim()
      : "";
  const s3SecretAccessKey =
    typeof environment.S3_SECRET_ACCESS_KEY === "string"
      ? environment.S3_SECRET_ACCESS_KEY.trim()
      : "";
  if (Boolean(s3AccessKeyId) !== Boolean(s3SecretAccessKey)) {
    throw new Error(
      "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together",
    );
  }
  if (s3Endpoint && (!s3AccessKeyId || !s3SecretAccessKey)) {
    throw new Error(
      "S3_ENDPOINT requires S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY",
    );
  }
  if (s3Endpoint) {
    try {
      const endpoint = new URL(s3Endpoint);
      if (
        (endpoint.protocol !== "https:" &&
          !(nodeEnv !== "production" && endpoint.protocol === "http:")) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash
      ) {
        throw new Error();
      }
    } catch {
      throw new Error(
        "S3_ENDPOINT must be a valid HTTPS URL (HTTP is allowed only outside production)",
      );
    }
  }

  const origins = String(environment.APP_ORIGINS ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (
    origins.some((origin) => {
      try {
        const url = new URL(origin);
        return (
          url.origin !== origin ||
          (url.protocol !== "http:" && url.protocol !== "https:") ||
          (nodeEnv === "production" && url.protocol !== "https:")
        );
      } catch {
        return true;
      }
    })
  ) {
    throw new Error(
      "APP_ORIGINS must be exact HTTP(S) origins, using HTTPS in production",
    );
  }

  const webAppUrl =
    typeof environment.WEB_APP_URL === "string"
      ? environment.WEB_APP_URL.trim()
      : "";
  if (webAppUrl) {
    try {
      const url = new URL(webAppUrl);
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (nodeEnv === "production" && url.protocol !== "https:")
      ) {
        throw new Error();
      }
    } catch {
      throw new Error("WEB_APP_URL must be an HTTP(S) URL using HTTPS in production");
    }
  }

  const redisUrl = new URL(
    String(environment.REDIS_URL ?? "redis://127.0.0.1:6379"),
  );
  if (
    (redisUrl.protocol !== "redis:" && redisUrl.protocol !== "rediss:") ||
    !redisUrl.hostname
  ) {
    throw new Error("REDIS_URL must use redis:// or rediss:// and include a hostname");
  }

  const googleKeys = [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REDIRECT_URI",
  ];
  const configuredGoogleKeys = googleKeys.filter(
    (key) => typeof environment[key] === "string" && environment[key],
  );
  if (configuredGoogleKeys.length && configuredGoogleKeys.length !== googleKeys.length) {
    throw new Error(
      "Google sign-in requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI",
    );
  }
  if (configuredGoogleKeys.length) {
    try {
      const callback = new URL(String(environment.GOOGLE_REDIRECT_URI));
      if (
        (callback.protocol !== "http:" && callback.protocol !== "https:") ||
        callback.username ||
        callback.password
      ) {
        throw new Error();
      }
    } catch {
      throw new Error("GOOGLE_REDIRECT_URI must be a valid HTTP(S) URL");
    }
    if (nodeEnv === "production") {
      const callback = new URL(String(environment.GOOGLE_REDIRECT_URI));
      if (callback.protocol !== "https:") {
        throw new Error("GOOGLE_REDIRECT_URI must use HTTPS in production");
      }
    }
  }

  const docusignKeys = [
    "DOCUSIGN_INTEGRATION_KEY",
    "DOCUSIGN_USER_ID",
    "DOCUSIGN_ACCOUNT_ID",
    "DOCUSIGN_PRIVATE_KEY",
    "DOCUSIGN_API_BASE_PATH",
    "DOCUSIGN_OAUTH_BASE_PATH",
    "DOCUSIGN_CONNECT_HMAC_SECRET",
  ];
  const configuredDocusignKeys = docusignKeys.filter(
    (key) =>
      typeof environment[key] === "string" &&
      String(environment[key]).trim(),
  );
  if (
    configuredDocusignKeys.length > 0 &&
    configuredDocusignKeys.length !== docusignKeys.length
  ) {
    throw new Error(
      `DocuSign requires ${docusignKeys.join(", ")} to be configured together`,
    );
  }
  if (configuredDocusignKeys.length) {
    for (const key of ["DOCUSIGN_USER_ID", "DOCUSIGN_ACCOUNT_ID"]) {
      if (
        typeof environment[key] !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          environment[key],
        )
      ) {
        throw new Error(`${key} must be a valid UUID`);
      }
    }

    const privateKey = String(environment.DOCUSIGN_PRIVATE_KEY).replace(
      /\\n/g,
      "\n",
    );
    if (
      !privateKey.includes("-----BEGIN PRIVATE KEY-----") &&
      !privateKey.includes("-----BEGIN RSA PRIVATE KEY-----")
    ) {
      throw new Error(
        "DOCUSIGN_PRIVATE_KEY must be a PEM-encoded RSA private key",
      );
    }
    if (String(environment.DOCUSIGN_CONNECT_HMAC_SECRET).length < 32) {
      throw new Error(
        "DOCUSIGN_CONNECT_HMAC_SECRET must be at least 32 characters long",
      );
    }

    try {
      const apiBasePath = new URL(
        String(environment.DOCUSIGN_API_BASE_PATH),
      );
      if (
        apiBasePath.protocol !== "https:" ||
        !/\.docusign\.(net|eu|com\.au)$/i.test(apiBasePath.hostname) ||
        apiBasePath.pathname.replace(/\/+$/, "") !== "/restapi" ||
        apiBasePath.username ||
        apiBasePath.password ||
        apiBasePath.search ||
        apiBasePath.hash
      ) {
        throw new Error();
      }
    } catch {
      throw new Error(
        "DOCUSIGN_API_BASE_PATH must be an HTTPS DocuSign API URL ending in /restapi",
      );
    }

    try {
      const oauthBasePath = new URL(
        String(environment.DOCUSIGN_OAUTH_BASE_PATH),
      );
      if (
        oauthBasePath.protocol !== "https:" ||
        !["account-d.docusign.com", "account.docusign.com"].includes(
          oauthBasePath.hostname.toLowerCase(),
        ) ||
        oauthBasePath.pathname !== "/" ||
        oauthBasePath.username ||
        oauthBasePath.password ||
        oauthBasePath.search ||
        oauthBasePath.hash
      ) {
        throw new Error();
      }
    } catch {
      throw new Error(
        "DOCUSIGN_OAUTH_BASE_PATH must be https://account-d.docusign.com or https://account.docusign.com",
      );
    }
  }

  return {
    ...environment,
    PORT: port,
    NODE_ENV: nodeEnv,
    APP_ORIGINS: origins.join(","),
    REDIS_URL: redisUrl.toString(),
    AWS_REGION: environment.AWS_REGION ?? "us-east-1",
    S3_REGION:
      typeof environment.S3_REGION === "string" && environment.S3_REGION.trim()
        ? environment.S3_REGION.trim()
        : environment.AWS_REGION ?? "us-east-1",
    ...(s3Endpoint ? { S3_ENDPOINT: s3Endpoint.replace(/\/+$/, "") } : {}),
    ...(s3AccessKeyId ? { S3_ACCESS_KEY_ID: s3AccessKeyId } : {}),
    ...(s3SecretAccessKey ? { S3_SECRET_ACCESS_KEY: s3SecretAccessKey } : {}),
    ...(configuredDocusignKeys.length
      ? {
          DOCUSIGN_PRIVATE_KEY: String(environment.DOCUSIGN_PRIVATE_KEY).replace(
            /\\n/g,
            "\n",
          ),
          DOCUSIGN_API_BASE_PATH: String(
            environment.DOCUSIGN_API_BASE_PATH,
          ).replace(/\/+$/, ""),
          DOCUSIGN_OAUTH_BASE_PATH: String(
            environment.DOCUSIGN_OAUTH_BASE_PATH,
          ).replace(/\/+$/, ""),
        }
      : {}),
  };
}
