/** The subset of expo-sqlite we use, so tests can run the same SQL on Node's SQLite. */
export interface SqlDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: (string | number | null)[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: (string | number | null)[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: (string | number | null)[]): Promise<T | null>;
}

// Append only. Never edit a released migration.
const MIGRATIONS = [
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY NOT NULL,
     projectName TEXT NOT NULL,
     sourceVideoUri TEXT NOT NULL,
     thumbnailUri TEXT,
     ballType TEXT NOT NULL CHECK (ballType IN ('tennis','hard')),
     cameraAngle TEXT NOT NULL CHECK (cameraAngle IN ('side','front','other')),
     videoDuration REAL,
     videoWidth INTEGER,
     videoHeight INTEGER,
     frameRate REAL,
     fileSize INTEGER,
     createdAt INTEGER NOT NULL,
     updatedAt INTEGER NOT NULL,
     status TEXT NOT NULL
   );
   CREATE INDEX projects_createdAt ON projects (createdAt DESC);
   CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`,
];

export async function migrate(db: SqlDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
  for (let version = row?.user_version ?? 0; version < MIGRATIONS.length; version++) {
    await db.execAsync(`BEGIN;\n${MIGRATIONS[version]}\nPRAGMA user_version = ${version + 1};\nCOMMIT;`);
  }
}
