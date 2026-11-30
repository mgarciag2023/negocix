import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Exercise the actual form submission handler without issuing a paid search.
const source = readFileSync(new URL("../src/pages/Configuration.tsx", import.meta.url), "utf8");
const start = source.indexOf("const handleSubmit =");
const end = source.indexOf("\n  return (", start);
const handler = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2022 });

for (const searchMode of ["segment", "cnae"]) {
  test(`allows empty products in ${searchMode} searches`, () => {
    const stored = new Map<string, string>();
    const destinations: string[] = [];
    const context = {
      country: "BR", customCountry: "", state: "RS", city: "Caxias do Sul",
      showZone: false, zone: "all", products: "", category: "", searchMode,
      selectedCustomers: ["Representantes"], selectedCnaes: ["4619200"],
      neighborhood: "", companySizes: [], revenueRange: "all", businessType: "all",
      digitalPresence: "all", digitalActivity: "all", ecommerceType: "",
      validSaoPauloZone: () => false,
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
      sessionStorage: { removeItem: () => {} },
      toast: () => {}, console: { log: () => {} },
      setTimeout: (callback: () => void) => callback(),
      navigate: (path: string) => destinations.push(path),
    };
    const submit = new Function(...Object.keys(context), `${handler}; return handleSubmit;`)(...Object.values(context));
    submit({ preventDefault() {} });
    expect(destinations).toEqual(["/resultados"]);
    expect(JSON.parse(stored.get("leadSearchConfig") ?? "null")?.products).toBe("");
  });
}