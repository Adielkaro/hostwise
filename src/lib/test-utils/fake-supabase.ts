import type { SupabaseClient } from "@supabase/supabase-js";

export interface FakeResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}

export interface RecordedQuery {
  table: string;
  calls: Array<[method: string, ...args: unknown[]]>;
}

const CHAIN_METHODS = [
  "select", "insert", "update", "upsert", "delete",
  "eq", "neq", "gte", "gt", "lte", "lt", "in", "is", "not",
  "order", "limit", "single", "maybeSingle",
];

/**
 * Minimal stand-in for a Supabase client in unit tests. Every builder method is chainable and
 * the builder resolves to the result configured for its table. Give an array to return a different
 * result for each successive query on the same table. Calls are recorded for assertions.
 */
export function fakeSupabase(results: Record<string, FakeResult | FakeResult[]>) {
  const queries: RecordedQuery[] = [];

  const nextResult = (table: string): FakeResult => {
    const configured = results[table];
    if (Array.isArray(configured)) return configured.shift() ?? { data: null, error: null };
    return configured ?? { data: [], error: null };
  };

  const client = {
    from(table: string) {
      const query: RecordedQuery = { table, calls: [] };
      queries.push(query);
      const result = nextResult(table);
      const builder: Record<string, unknown> = {
        then(resolve: (r: FakeResult) => unknown, reject?: (e: unknown) => unknown) {
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      for (const method of CHAIN_METHODS) {
        builder[method] = (...args: unknown[]) => {
          query.calls.push([method, ...args]);
          return builder;
        };
      }
      return builder;
    },
  };

  return { db: client as unknown as SupabaseClient, queries };
}
