type JsonRecord = Record<string, any>;

export interface SelfHostMemoryClientOptions {
  apiKey?: string;
  host?: string;
  defaultUserId?: string;
  defaultAppId?: string;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanObject(input: JsonRecord): JsonRecord {
  const out: JsonRecord = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== null) out[key] = value;
  }
  return out;
}

function normalizeHost(host: string): string {
  return host.replace(/\/+$/, "");
}

function mergeFilterClause(target: JsonRecord, clause: unknown): void {
  if (!isRecord(clause)) return;

  for (const [key, value] of Object.entries(clause)) {
    if (key === "AND" && Array.isArray(value)) {
      for (const item of value) mergeFilterClause(target, item);
      continue;
    }

    if (key === "OR" && Array.isArray(value)) {
      if (value.length === 1) {
        mergeFilterClause(target, value[0]);
      } else {
        target.OR = value.map((item) => normalizeFilters(item));
      }
      continue;
    }

    if (key === "metadata" && isRecord(value)) {
      mergeFilterClause(target, value);
      continue;
    }

    target[key] = value;
  }
}

function normalizeFilters(filters: unknown, defaultUserId?: string): JsonRecord {
  const normalized: JsonRecord = {};
  mergeFilterClause(normalized, filters);

  if (!normalized.user_id && !normalized.agent_id && !normalized.run_id && defaultUserId) {
    normalized.user_id = defaultUserId;
  }

  return normalized;
}

function optionValue(filters: JsonRecord, key: string): string | undefined {
  const value = filters[key];
  if (typeof value !== "string" || value === "*") return undefined;
  return value;
}

function getMemoryResults(response: any): any[] {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.results)) return response.results;
  return [];
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected === undefined || expected === null || expected === "*") return true;
  if (!isRecord(expected)) return actual === expected;

  if ("eq" in expected) return actual === expected.eq;
  if ("ne" in expected) return actual !== expected.ne;
  if ("in" in expected) return Array.isArray(expected.in) && expected.in.includes(actual);
  if ("nin" in expected) return Array.isArray(expected.nin) && !expected.nin.includes(actual);
  if ("contains" in expected) return String(actual ?? "").includes(String(expected.contains));
  if ("icontains" in expected) {
    return String(actual ?? "").toLowerCase().includes(String(expected.icontains).toLowerCase());
  }

  return actual === expected;
}

function clientSideFilter(memories: any[], filters: JsonRecord): any[] {
  const skipped = new Set(["AND", "OR", "NOT"]);
  return memories.filter((memory) => {
    const metadata = isRecord(memory?.metadata) ? memory.metadata : {};
    const fields = {
      ...metadata,
      user_id: memory?.user_id ?? metadata.user_id,
      agent_id: memory?.agent_id ?? metadata.agent_id,
      run_id: memory?.run_id ?? metadata.run_id,
      app_id: memory?.app_id ?? metadata.app_id,
    };

    for (const [key, expected] of Object.entries(filters)) {
      if (skipped.has(key)) continue;
      if (!matchesCondition((fields as JsonRecord)[key], expected)) return false;
    }
    return true;
  });
}

export class SelfHostMemoryClient {
  private readonly apiKey?: string;
  private readonly host: string;
  private readonly defaultUserId?: string;
  private readonly defaultAppId?: string;

  readonly client: { get: (path: string) => Promise<{ data: any }> };

  constructor(options: SelfHostMemoryClientOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.MEM0_API_KEY;
    this.host = normalizeHost(
      options.host ?? process.env.MEM0_SELF_HOST_URL ?? process.env.MEM0_HOST ?? "http://localhost:8888",
    );
    this.defaultUserId = options.defaultUserId;
    this.defaultAppId = options.defaultAppId;
    this.client = {
      get: async (path: string) => {
        if (path.startsWith("/v1/event/")) {
          return {
            data: {
              status: "UNSUPPORTED",
              message: "Self-host Mem0 REST writes are synchronous and do not expose event status.",
            },
          };
        }
        return { data: await this.request("GET", path) };
      },
    };
  }

  async add(messages: Array<{ role: string; content: string }>, options: JsonRecord = {}): Promise<any> {
    const metadata = { ...(isRecord(options.metadata) ? options.metadata : {}) };
    const appId = options.app_id ?? this.defaultAppId;
    if (appId && metadata.app_id === undefined) metadata.app_id = appId;

    return this.request("POST", "/memories", {
      body: cleanObject({
        messages,
        user_id: options.user_id ?? this.defaultUserId,
        agent_id: options.agent_id,
        run_id: options.run_id,
        metadata,
        infer: options.infer,
        memory_type: options.memory_type,
        prompt: options.prompt,
      }),
    });
  }

  async search(query: string, options: JsonRecord = {}): Promise<any> {
    const filters = normalizeFilters(options.filters, this.defaultUserId);
    return this.request("POST", "/search", {
      body: cleanObject({
        query,
        filters,
        top_k: options.topK ?? options.top_k,
        threshold: options.threshold,
        explain: options.explain,
      }),
    });
  }

  async getAll(options: JsonRecord = {}): Promise<any> {
    const filters = normalizeFilters(options.filters, this.defaultUserId);
    const page = Number(options.page ?? 1);
    const pageSize = Number(options.pageSize ?? options.page_size ?? options.topK ?? options.top_k ?? 20);
    const fetchLimit = Math.max(page * pageSize, pageSize);

    const response = await this.request("GET", "/memories", {
      query: cleanObject({
        user_id: optionValue(filters, "user_id"),
        agent_id: optionValue(filters, "agent_id"),
        run_id: optionValue(filters, "run_id"),
        top_k: fetchLimit,
      }),
    });

    const filtered = clientSideFilter(getMemoryResults(response), filters);
    const start = Math.max(page - 1, 0) * pageSize;
    return {
      results: filtered.slice(start, start + pageSize),
      count: filtered.length,
    };
  }

  async get(id: string): Promise<any> {
    return this.request("GET", `/memories/${encodeURIComponent(id)}`);
  }

  async update(id: string, options: { text?: string; metadata?: JsonRecord }): Promise<any> {
    return this.request("PUT", `/memories/${encodeURIComponent(id)}`, {
      body: cleanObject({
        text: options.text,
        metadata: options.metadata,
      }),
    });
  }

  async delete(id: string): Promise<any> {
    return this.request("DELETE", `/memories/${encodeURIComponent(id)}`);
  }

  async deleteAll(options: JsonRecord = {}): Promise<any> {
    const filters = normalizeFilters(options, this.defaultUserId);
    const memories = await this.getAll({ filters, page: 1, pageSize: 1000 });
    const ids = getMemoryResults(memories).map((memory) => memory.id).filter(Boolean);

    for (const id of ids) {
      await this.delete(id);
    }

    return { message: "Deleted matching memories", deleted: ids.length };
  }

  async deleteUsers(_options: JsonRecord = {}): Promise<any> {
    return {
      unsupported: true,
      message: "Self-host Mem0 REST does not expose entity deletion; delete matching memories instead.",
    };
  }

  async users(_options: JsonRecord = {}): Promise<any> {
    return {
      unsupported: true,
      message: "Self-host Mem0 REST does not expose entity listing.",
    };
  }

  async getProject(_options: JsonRecord = {}): Promise<any> {
    return { custom_categories: [] };
  }

  async updateProject(_options: JsonRecord = {}): Promise<any> {
    return {
      unsupported: true,
      message: "Self-host Mem0 REST does not expose project category configuration.",
    };
  }

  private async request(
    method: string,
    path: string,
    options: { query?: JsonRecord; body?: JsonRecord } = {},
  ): Promise<any> {
    const url = new URL(path.replace(/^\/+/, ""), `${this.host}/`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = {};
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (options.body) headers["Content-Type"] = "application/json";

    const response = await fetch(url, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    const data = text ? tryParseJson(text) : {};

    if (!response.ok) {
      const detail = isRecord(data) ? data.detail ?? data.message ?? text : text;
      throw new Error(`Mem0 self-host ${method} ${url.pathname} failed (${response.status}): ${detail}`);
    }

    return data;
  }
}

function tryParseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
