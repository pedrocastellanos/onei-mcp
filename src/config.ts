
import "dotenv/config";

function numberFromEnv(
  name: string,
  fallback: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  const raw = process.env[name];
  if (!raw) return fallback;

  const value = Number(raw);

  if (!Number.isFinite(value) || value <= 0) {
    return fallback;
  }

  return Math.min(Math.floor(value), maximum);
}

const officialHosts = (
  process.env.ONEI_ALLOWED_HOSTS ??
  "www.onei.gob.cu,onei.gob.cu"
)
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

const externalLinkHosts = ["cloud.minem.cu"];

export const config = {
  baseUrl: new URL(
    process.env.ONEI_BASE_URL ?? "https://www.onei.gob.cu/",
  ),

  // Hosts from which the server may issue HTTP requests.
  requestHosts: officialHosts,
  // Additional hosts whose URLs may be extracted and returned, never fetched.
  extractableLinkHosts: [...officialHosts, ...externalLinkHosts],

  userAgent:
    process.env.ONEI_USER_AGENT ??
    "ONEI-MCP/2.0 (public-information-access)",

  timeoutMs: numberFromEnv("REQUEST_TIMEOUT_MS", 15_000, 120_000),

  maxPages: numberFromEnv("CRAWL_MAX_PAGES", 16, 50),

  crawlConcurrency: numberFromEnv(
    "CRAWL_CONCURRENCY",
    4,
    8,
  ),

  cacheTtlMs:
    numberFromEnv("CACHE_TTL_SECONDS", 900, 86_400) * 1000,

  maxResponseBytes: numberFromEnv(
    "MAX_RESPONSE_BYTES",
    8 * 1024 * 1024,
  ),

  maxRedirects: numberFromEnv("MAX_REDIRECTS", 5, 10),

  host: process.env.HOST ?? "127.0.0.1",

  port: numberFromEnv("PORT", 3333, 65535),

  apiToken: process.env.MCP_API_TOKEN ?? "",
};

if (!["http:", "https:"].includes(config.baseUrl.protocol)) {
  throw new Error("ONEI_BASE_URL debe utilizar HTTP o HTTPS.");
}

if (!config.requestHosts.includes(config.baseUrl.hostname.toLowerCase())) {
  throw new Error(
    `El host de ONEI_BASE_URL no está autorizado: ${config.baseUrl.hostname}`,
  );
}

function parseHttpsUrl(input: string | URL): URL {
  const url =
    input instanceof URL
      ? new URL(input.toString())
      : new URL(input, config.baseUrl);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Solo se permiten URL HTTP/HTTPS.");
  }

  if (url.username || url.password) {
    throw new Error("No se permiten credenciales en la URL.");
  }

  if (url.protocol !== "https:") {
    throw new Error("Solo se permiten URL HTTPS.");
  }

  return url;
}

export function assertRequestUrl(input: string | URL): URL {
  const url = parseHttpsUrl(input);

  if (!config.requestHosts.includes(url.hostname.toLowerCase())) {
    throw new Error(`Host no autorizado: ${url.hostname}`);
  }

  return url;
}

export function assertExtractableUrl(input: string | URL): URL {
  const url = parseHttpsUrl(input);

  if (!config.extractableLinkHosts.includes(url.hostname.toLowerCase())) {
    throw new Error(`Host de descarga no autorizado: ${url.hostname}`);
  }

  return url;
}

export function extractableLinkUrl(input: string | URL, base?: string | URL): URL {
  const url = parseHttpsUrl(base ? new URL(String(input), base) : input);

  if (!config.extractableLinkHosts.includes(url.hostname.toLowerCase())) {
    throw new Error(`Host de enlace no autorizado: ${url.hostname}`);
  }

  return url;
}
