import { limits, type RequestSource } from "../limits.ts";


const BASE = "https://cricket.sportmonks.com/api/v2.0";
const TIMEOUT_MS = 10_000;
const RETRIES = 2; // network errors, timeouts and 5xx only; 4xx and 429 are never retried
const RETRY_BASE_MS = 300; // 300 ms, then 600 ms (plus a little jitter)
export const MAX_PAGES = 10; // 100 items per page
const PAGE_CONCURRENCY = 3;

type SmResponse = { data: unknown; meta?: { last_page?: number } };
type ErrorKind = "auth" | "rate_limit" | "network" | "server" | "bad_response";

export class NotFound extends Error {}
export class SportmonksError extends Error {
  kind: ErrorKind;
  status?: number;
  constructor(kind: ErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function attempt(path: string, params: Record<string, string>, source: RequestSource): Promise<SmResponse> {
  const token = process.env.SPORTMONKS_API_TOKEN;
  if (!token) throw new SportmonksError("auth", "SPORTMONKS_API_TOKEN is not set (see .env.example)");
  limits.before(path.split("/")[0], source);

  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}?${new URLSearchParams({ api_token: token, ...params })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new SportmonksError("network", `Sportmonks ${path}: ${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}`);
  }
  limits.after(res);

  if (res.status === 404) throw new NotFound(`Sportmonks ${path}: not found`);
  if (res.status === 401 || res.status === 403) throw new SportmonksError("auth", `Sportmonks ${path}: token rejected (HTTP ${res.status})`, res.status);
  if (res.status === 429) throw new SportmonksError("rate_limit", `Sportmonks ${path}: rate limited`, 429);
  if (res.status >= 500) throw new SportmonksError("server", `Sportmonks ${path}: HTTP ${res.status}`, res.status);

  let json: unknown;
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new SportmonksError("bad_response", `Sportmonks ${path}: ${res.ok ? "empty or non-JSON response" : `HTTP ${res.status}`}`, res.status);
  }
  if (!isRecord(json)) throw new SportmonksError("bad_response", `Sportmonks ${path}: unexpected response`, res.status);
  // Sportmonks' per-endpoint limit arrives as HTTP 400 "Too Many Attempts.", not 429 (seen in production).
  if (/too many attempts/i.test(JSON.stringify(json.message ?? ""))) {
    limits.pause(path.split("/")[0]);
    throw new SportmonksError("rate_limit", `Sportmonks ${path}: rate limited`, res.status);
  }
  if (!res.ok || json.status === "error") throw new SportmonksError("bad_response", `Sportmonks ${path}: ${JSON.stringify(json.message ?? res.status)}`, res.status);
  if (!("data" in json)) throw new SportmonksError("bad_response", `Sportmonks ${path}: response has no data`, res.status);
  return json as SmResponse;
}

async function request(path: string, params: Record<string, string>, source: RequestSource): Promise<SmResponse> {
  for (let tries = 0; ; tries++) {
    try {
      return await attempt(path, params, source);
    } catch (e) {
      const transient = e instanceof SportmonksError && (e.kind === "network" || e.kind === "server");
      if (!transient || tries >= RETRIES) throw e;
      await sleep(RETRY_BASE_MS * 2 ** tries + Math.random() * 100);
    }
  }
}

// One object, e.g. fixtures/123. A missing (null) object counts as not found.
export async function smOne<T>(path: string, params: Record<string, string> = {}, source: RequestSource = "web"): Promise<T> {
  const { data } = await request(path, params, source);
  if (!isRecord(data)) throw new NotFound(`Sportmonks ${path}: not found`);
  return data as T; // shape checked by the caller where it matters (see hasTeams)
}

// One page of a list, e.g. teams.
export async function smList<T>(path: string, params: Record<string, string> = {}, source: RequestSource = "web"): Promise<T[]> {
  const { data } = await request(path, params, source);
  if (!Array.isArray(data)) throw new SportmonksError("bad_response", `Sportmonks ${path}: expected a list`);
  return data as T[];
}

// Every page of a list (up to MAX_PAGES), a few pages at a time, without duplicates.
export async function smAll<T extends { id: number }>(path: string, params: Record<string, string>, source: RequestSource = "web"): Promise<T[]> {
  const query = { ...params, per_page: "100" };
  const first = await request(path, query, source);
  const lastPage = Math.max(1, Number(first.meta?.last_page) || 1);
  const pages = Math.min(lastPage, MAX_PAGES);
  if (lastPage > MAX_PAGES) console.warn(`Sportmonks ${path}: ${lastPage} pages, only the first ${MAX_PAGES} were read`);

  const responses = [first];
  for (let page = 2; page <= pages; page += PAGE_CONCURRENCY) {
    const batch = Array.from({ length: Math.min(PAGE_CONCURRENCY, pages - page + 1) }, (_, i) => page + i);
    responses.push(...(await Promise.all(batch.map((n) => request(path, { ...query, page: String(n) }, source)))));
  }
  const items = responses.flatMap((r) => (Array.isArray(r.data) ? (r.data as T[]) : []));
  return [...new Map(items.map((x) => [x.id, x])).values()];
}
