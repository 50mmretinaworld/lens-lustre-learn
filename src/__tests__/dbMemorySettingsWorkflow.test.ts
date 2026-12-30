/**
 * `.github/workflows/db-memory-settings.yml` holds the SUPABASE_ACCESS_TOKEN
 * and can restart the live database. It may only do the five fixed things the
 * Owner agreed to on 30 Dec 2026, by hand, on the lane its branch belongs to,
 * and it must never print the JWT secret the Data API answer carries.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const text = readFileSync(join(process.cwd(), ".github/workflows/db-memory-settings.yml"), "utf8").replace(/\r/g, "");
const code = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
const runs = [...code.matchAll(/^ {8}run: \|\n((?: {10}.*\n|\n)+)/gm)].map((m) => m[1]);
const curls = code.split("\n").filter((l) => /\bcurl\b/.test(l));

describe("db-memory-settings.yml", () => {
  it("is started by hand only, with read-only repository rights and no outside actions", () => {
    const on = code.slice(code.search(/^on:/m), code.search(/^concurrency:/m));
    expect(on.split("\n").filter((l) => /^ {2}\S/.test(l))).toEqual(["  workflow_dispatch:"]);
    expect(code).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(code).not.toMatch(/^\s*-?\s*uses:/m);
  });

  it("the lane is fixed by target + full branch ref, and must be confirmed", () => {
    expect(code).toContain("BRANCH_REF: ${{ github.ref }}");
    expect(code).toMatch(/production\) WANT=refs\/heads\/main;\s+REF=jtdtehuqtinjxropkkcn ;;/);
    expect(code).toMatch(/staging\)\s+WANT=refs\/heads\/staging; REF=fpszggreishhuvdpkmdr ;;/);
    expect(code).toContain('if [ "$CONFIRM" != "$TARGET_LANE" ]; then');
  });

  it("knows exactly four changes", () => {
    expect([...code.matchAll(/BODY='([^']*)'/g)].map((m) => m[1])).toEqual([
      '{"shared_buffers":"128MB","restart_database":true}',
      '{"shared_buffers":"224MB","restart_database":true}',
      '{"db_pool":7}',
      '{"db_pool":null}',
    ]);
    expect(code).toContain("options: [show, shared_buffers=128MB, shared_buffers=224MB, db_pool=7, db_pool=automatic]");
  });

  it("one PATCH, all other calls plain reads whose answer goes through a named-field filter", () => {
    expect(curls).toHaveLength(6);
    expect(curls.filter((l) => /-X PATCH/.test(l))).toHaveLength(1);
    const reads = curls.filter((l) => !/-X PATCH/.test(l));
    for (const l of reads) {
      expect(l.trim()).toMatch(/^curl -sS -f -H "Authorization: Bearer \$SUPABASE_ACCESS_TOKEN" "\$API(\/config\/database\/postgres|\/postgrest)?" \| jq -c '\{(overrides: \.|db_pool: \.db_pool|status: \.status)\}'$/);
      if (l.includes("/postgrest")) expect(l).toContain("{db_pool: .db_pool}");
    }
  });

  it("prints no token and no secret, and puts no expression inside a script", () => {
    expect(runs).toHaveLength(4);
    for (const r of runs) {
      expect(r).not.toContain("${{");
      expect(r).not.toMatch(/set -[a-z]*x|--verbose|--trace|\s-v\s|\bcat\b|jwt/i);
    }
  });
});
