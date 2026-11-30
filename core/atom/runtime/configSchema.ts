import { migrations } from "../../store/migrations";

export const CONFIG_SCHEMA_VERSION = Math.max(
  1,
  ...migrations.map((migration) => migration.version),
);
