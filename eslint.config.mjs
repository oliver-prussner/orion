import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Module boundaries (docs/ARCHITECTURE.md §2, CLAUDE.md §4).
// A module may import from src/core, src/lib and its own folder only.
// Keep this list in sync with src/modules and src/app/_shell/modules.ts.
const MODULES = [
  "dashboard",
  "research",
  "chat",
  "portfolio",
  "comparisons",
  "valuation",
  "watchlists",
  "automations",
  "settings",
];

const NO_APP = {
  group: ["@/app", "@/app/**"],
  message: "Only src/app may import route code.",
};
const NO_MODULES = {
  group: ["@/modules", "@/modules/**"],
  message: "Shared code must not depend on a module (ARCHITECTURE §2).",
};
const NO_RELATIVE_ESCAPE = {
  group: ["../../**"],
  message: "Use the @/ alias to import from outside your own folder.",
};

const moduleBoundaries = MODULES.map((name) => ({
  files: [`src/modules/${name}/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          NO_APP,
          NO_RELATIVE_ESCAPE,
          {
            group: ["@/modules/*", `!@/modules/${name}`],
            message: `The ${name} module may not import another module. Share code through src/core instead.`,
          },
        ],
      },
    ],
  },
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...moduleBoundaries,
  {
    files: ["src/core/**/*.{ts,tsx}", "src/lib/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [NO_APP, NO_MODULES] }],
    },
  },
  {
    files: ["src/lib/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            NO_APP,
            NO_MODULES,
            { group: ["@/core", "@/core/**"], message: "src/lib holds generic helpers and must not depend on core services." },
          ],
        },
      ],
    },
  },
  {
    // The finance library is pure: no I/O, no framework, no other core service.
    files: ["src/core/finance/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            NO_APP,
            NO_MODULES,
            {
              group: ["@/core/*", "!@/core/finance"],
              message: "core/finance must stay pure: it may not import other core services.",
            },
            {
              group: ["next", "next/**", "react", "react/**", "react-dom", "@supabase/**", "drizzle-orm", "drizzle-orm/**", "node:*", "fs", "path", "http", "https", "child_process"],
              message: "core/finance must stay pure: no I/O, framework or database imports.",
            },
          ],
        },
      ],
    },
  },
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
