import type { SupabaseClient } from "@supabase/supabase-js";

export interface FakeResult {
  data: unknown;
  error: { message: string } | null;
}

export interface RecordedQuery {
  table: string;
  calls: Array<[method: string, ...args: unknown[]]>;
}

/**
 * Minimal stand-in for a Supabase client in unit tests. Every builder method is chainable and
 * the builder resolves to the result configured for its table. Calls are recorded for assertions.
 */
export function fakeSupabase(results: Record<string, FakeResult>) {
  const queries: RecordedQuery[] = [];

  const client = {
    from(table: string) {
      const query: RecordedQuery = { table, calls: [] };
      queries.push(query);
      const result = results[table] ?? { data: [], error: null };
      const builder: Record<string, unknown> = {
        then(resolve: (r: FakeResult) => unknown, reject?: (e: unknown) => unknown) {
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      for (const method of ["select", "eq", "gte", "gt", "lte", "lt", "order"]) {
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
