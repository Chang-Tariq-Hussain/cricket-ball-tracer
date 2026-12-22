import type { SqlDatabase } from '@/services/database/database';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

/** Runs the app's real SQL on Node's built-in SQLite. */
export function nodeDatabase(path = ':memory:'): SqlDatabase & { close(): void } {
  const db = new DatabaseSync(path);
  return {
    execAsync: async (sql) => db.exec(sql),
    runAsync: async (sql, params) => db.prepare(sql).run(...params),
    getAllAsync: async <T>(sql: string, params: (string | number | null)[]) =>
      db.prepare(sql).all(...params).map((row) => ({ ...row })) as T[],
    getFirstAsync: async <T>(sql: string, params: (string | number | null)[]) => {
      const row = db.prepare(sql).get(...params);
      return row ? ({ ...row } as T) : null;
    },
    close: () => db.close(),
  };
}
