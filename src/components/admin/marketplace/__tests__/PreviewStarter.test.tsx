/** Admin → Marketplace → Settings → Preview starter, and the workflow's side of the same trigger (SQL 20261226_8100). */
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import PreviewStarter from "../PreviewStarter";

const base = { key_set: false, key_set_at: null, last_wake_at: null, last_ok_at: null, last_scan_at: null, last_error: null, waiting: 0 };
const KEY = "github_pat_" + "A".repeat(60);

describe("Preview starter", () => {
  beforeEach(() => rpc.mockReset());

  it("no key: says so, no Start button; saving sends the key once and empties the box", async () => {
    rpc.mockImplementation(async (fn: string) => ({
      data: fn === "admin_mp_preview_key_set" ? { ...base, key_set: true, key_set_at: "2026-12-26T05:00:00Z", waiting: 2 } : base, error: null,
    }));
    render(<PreviewStarter />);
    expect(await screen.findByText(/No key saved yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start now/ })).toBeNull();
    const box = screen.getByLabelText("GitHub key") as HTMLInputElement;
    expect(box.type).toBe("password");
    fireEvent.change(box, { target: { value: ` ${KEY} ` } });
    fireEvent.click(screen.getByRole("button", { name: /Save key/ }));
    expect(await screen.findByText(/Photos waiting: 2/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("admin_mp_preview_key_set", { _key: KEY });
    expect(box.value).toBe("");
    expect(document.body.textContent).not.toContain("github_pat_A");
  });

  it("a refused key is shown in plain words, and Start now asks the database", async () => {
    rpc.mockImplementation(async (fn: string) => ({
      data: fn === "admin_mp_preview_start" ? "started" : { ...base, key_set: true, last_error: "GitHub answered 401" }, error: null,
    }));
    render(<PreviewStarter />);
    expect(await screen.findByText(/The last start failed: GitHub answered 401/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Start now/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_mp_preview_start"));
  });
});

describe("the database and the workflow agree on the trigger", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), "utf8");
  const yml = read(".github/workflows/market-preview.yml");
  const sql = read("supabase/migrations/20261226_8100_marketplace_preview_wake.sql");

  it("same task name, and other deployments are ignored", () => {
    expect(sql).toContain("'task', 'market-preview'");
    expect(yml).toMatch(/^ {2}deployment:/m);
    expect(yml).toContain("if: github.event_name != 'deployment' || github.event.deployment.task == 'market-preview'");
  });

  it("never asks for a key that could start a migration or a release", () => {
    expect(sql).not.toMatch(/api\.github\.com[^']*\/(dispatches|actions)/);
    expect(sql).toContain("^github_pat_");
  });
});
