import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import eslintConfigPrettier from "eslint-config-prettier";
import eslintPluginVue from "eslint-plugin-vue";
import vueParser from "vue-eslint-parser";
import autoImports from "./auto-eslint.mjs";

export default defineConfig(
  globalIgnores([
    "**/node_modules/",
    "**/dist/",
    "**/out/",
    "**/target/",
    "**/build/",
    "**/resources/",
    "**/public/",
    "**/.git/",
    "**/.vitepress/",
    "history/",
    "native/*/index.d.ts",
  ]),
  tseslint.configs.recommended,
  { languageOptions: { globals: autoImports.globals } },
  eslintPluginVue.configs["flat/recommended"],
  {
    files: ["**/*.vue"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
        extraFileExtensions: [".vue"],
        parser: tseslint.parser,
      },
    },
  },
  {
    files: ["**/*.{ts,mts,tsx,vue}"],
    rules: {
      "vue/require-default-prop": "off",
      "vue/multi-word-component-names": "off",
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-undef": "off",
      "vue/block-lang": [
        "error",
        {
          script: {
            lang: "ts",
          },
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "electron",
              message: "SPlayer Atom is Linux Core + Web Control; do not reintroduce Electron.",
            },
            {
              name: "electron-log",
              message: "Core logs go to stdout/stderr via @main/utils/logger.",
            },
          ],
          patterns: [
            {
              group: ["electron/*", "@electron/*"],
              message: "SPlayer Atom is Linux Core + Web Control; do not reintroduce Electron.",
            },
            {
              group: ["**/native/*/index.d.ts", "**/native/*/index"],
              message: "Import generated native addon types from @splayer/* instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx,vue}"],
    ignores: ["src/**/*.test.ts", "src/**/*.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            "electron",
            "electron-log",
            "better-sqlite3",
            "ws",
            "hono",
            "atomically",
            "undici",
            "fs",
            "fs/promises",
            "path",
            "child_process",
            "os",
            "crypto",
            "http",
            "https",
            "net",
            "dgram",
          ].map((name) => ({
            name,
            message: "Web Control must communicate only through Core HTTP/WS contracts.",
          })),
          patterns: [
            {
              group: [
                "@main",
                "@main/*",
                "@splayer/*",
                "node:*",
                "@hono/*",
                "electron/*",
                "@electron/*",
              ],
              message: "Web Control must not import Core, native addons, or Node/Electron APIs.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["core/**/*.{ts,mts}"],
    ignores: ["core/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["electron", "electron-log", "vue", "pinia", "vue-router", "localforage"].map(
            (name) => ({
              name,
              message: "Core must not depend on Web Control UI or Electron modules.",
            }),
          ),
          patterns: [
            {
              group: ["@/*", "@pixi/*", "electron/*", "@electron/*", "**/native/*/index.d.ts"],
              message: "Core must not import Web Control UI, Electron, or raw native index.d.ts.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["shared/**/*.{ts,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["electron", "electron-log", "better-sqlite3", "vue", "pinia", "hono", "ws"].map(
            (name) => ({
              name,
              message: "shared/ holds pure cross-process protocol and domain contracts.",
            }),
          ),
          patterns: [
            {
              group: ["@main", "@main/*", "@/*", "node:*", "electron/*", "@electron/*"],
              message: "shared/ must not depend on Core, Web Control, or Node built-ins.",
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
