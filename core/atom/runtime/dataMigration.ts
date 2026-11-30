import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { CONFIG_SCHEMA_VERSION } from "./configSchema";
import { DATABASE_SCHEMA_VERSION } from "../../database/migration";
import { dataRoot as defaultDataRoot } from "../../utils/paths";

const SETTINGS_VERSION_KEY = "__configVersion";

export interface CoreDataSchemaState {
  databaseVersion: number | null;
  configVersion: number | null;
  databaseNeedsMigration: boolean;
  configNeedsMigration: boolean;
}

interface CoreDataPaths {
  dataRoot: string;
  databaseFile: string;
  configDir: string;
  settingsFile: string;
  backupsDir: string;
}

export interface CoreDataMigrationOptions {
  dataRoot?: string;
  now?: Date;
}

const resolvePaths = (dataRoot: string): CoreDataPaths => {
  const configDir = path.join(dataRoot, "config");
  return {
    dataRoot,
    databaseFile: path.join(dataRoot, "database", "library.db"),
    configDir,
    settingsFile: path.join(configDir, "settings.json"),
    backupsDir: path.join(dataRoot, "backups"),
  };
};

const readDatabaseVersion = (file: string): number | null => {
  if (!existsSync(file)) return null;
  const database = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return database.pragma("user_version", { simple: true }) as number;
  } finally {
    database.close();
  }
};

const readConfigVersion = (file: string): number | null => {
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const version = raw[SETTINGS_VERSION_KEY] ?? 0;
  if (!Number.isInteger(version) || Number(version) < 0) {
    throw new Error(`Invalid config schema version: ${String(version)}`);
  }
  return Number(version);
};

export const inspectCoreDataSchema = (dataRoot = defaultDataRoot): CoreDataSchemaState => {
  const paths = resolvePaths(dataRoot);
  const databaseVersion = readDatabaseVersion(paths.databaseFile);
  const configVersion = readConfigVersion(paths.settingsFile);
  if (databaseVersion !== null && databaseVersion > DATABASE_SCHEMA_VERSION) {
    throw new Error(
      `Database schema ${databaseVersion} is newer than supported ${DATABASE_SCHEMA_VERSION}`,
    );
  }
  if (configVersion !== null && configVersion > CONFIG_SCHEMA_VERSION) {
    throw new Error(
      `Config schema ${configVersion} is newer than supported ${CONFIG_SCHEMA_VERSION}`,
    );
  }
  return {
    databaseVersion,
    configVersion,
    databaseNeedsMigration: databaseVersion !== null && databaseVersion < DATABASE_SCHEMA_VERSION,
    configNeedsMigration: configVersion !== null && configVersion < CONFIG_SCHEMA_VERSION,
  };
};

const timestampId = (now: Date): string => now.toISOString().replace(/[:.]/g, "-");
const quoteSqlString = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const createMigrationBackup = (
  state: CoreDataSchemaState,
  paths: CoreDataPaths,
  now: Date,
): string => {
  const backupDir = path.join(
    paths.backupsDir,
    `migration-${timestampId(now)}-db${state.databaseVersion ?? "new"}-cfg${state.configVersion ?? "new"}`,
  );
  mkdirSync(backupDir, { recursive: false });

  if (state.databaseVersion !== null) {
    const database = new Database(paths.databaseFile, { fileMustExist: true });
    try {
      database.exec(`VACUUM INTO ${quoteSqlString(path.join(backupDir, "library.db"))}`);
    } finally {
      database.close();
    }
  }
  if (state.configVersion !== null && existsSync(paths.configDir)) {
    cpSync(paths.configDir, path.join(backupDir, "config"), {
      recursive: true,
      preserveTimestamps: true,
    });
  }

  writeFileSync(
    path.join(backupDir, "manifest.json"),
    `${JSON.stringify(
      {
        createdAt: now.toISOString(),
        database: { from: state.databaseVersion, to: DATABASE_SCHEMA_VERSION },
        config: { from: state.configVersion, to: CONFIG_SCHEMA_VERSION },
      },
      null,
      2,
    )}\n`,
  );
  return backupDir;
};

export const prepareCoreDataMigration = (options: CoreDataMigrationOptions = {}): string | null => {
  const dataRoot = options.dataRoot ?? defaultDataRoot;
  const state = inspectCoreDataSchema(dataRoot);
  if (!state.databaseNeedsMigration && !state.configNeedsMigration) return null;
  const paths = resolvePaths(dataRoot);
  mkdirSync(paths.backupsDir, { recursive: true });
  return createMigrationBackup(state, paths, options.now ?? new Date());
};
