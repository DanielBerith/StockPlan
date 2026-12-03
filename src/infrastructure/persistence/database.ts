import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";

export type Db = BetterSQLite3Database;

export interface AppDatabase {
  readonly sqlite: Database.Database;
  readonly db: Db;
  close(): void;
}

/** The generated migrations, found the same way from src (tsx, tests) and from dist (node). */
export const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

export function openDatabase(path: string): AppDatabase {
  const sqlite = new Database(path);
  sqlite.pragma("foreign_keys = ON");
  if (path !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("busy_timeout = 5000");
  }
  const db = drizzle(sqlite);
  return {
    sqlite,
    db,
    close: () => {
      if (sqlite.open) {
        sqlite.close();
      }
    },
  };
}

export function applyMigrations(database: AppDatabase): void {
  migrate(database.db, { migrationsFolder });
}
