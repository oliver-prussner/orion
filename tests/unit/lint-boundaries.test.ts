import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Checks the module-boundary rules in eslint.config.mjs (ARCHITECTURE §2) against sample code.
const eslint = new ESLint();

async function restrictedImports(filePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.filter((m) => m.ruleId === "no-restricted-imports").length ?? 0;
}

describe("module boundaries", () => {
  it("blocks a module from importing another module", async () => {
    expect(await restrictedImports("src/modules/research/x.ts", 'import "@/modules/chat";')).toBe(1);
  });

  it("allows a module to import itself, core and lib", async () => {
    const code = 'import "@/modules/research/ui/research-page"; import "@/core/db"; import "@/lib/module-info";';
    expect(await restrictedImports("src/modules/research/x.ts", code)).toBe(0);
  });

  it("blocks core and lib from importing modules", async () => {
    expect(await restrictedImports("src/core/db/x.ts", 'import "@/modules/portfolio";')).toBe(1);
    expect(await restrictedImports("src/lib/x.ts", 'import "@/modules/portfolio";')).toBe(1);
  });

  it("keeps core/finance free of I/O and other core services", async () => {
    const code = 'import "node:fs"; import "@/core/db"; import "@supabase/supabase-js"; import "@/core/finance/decimal";';
    expect(await restrictedImports("src/core/finance/x.ts", code)).toBe(3);
  });
});
