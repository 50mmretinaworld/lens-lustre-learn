/**
 * Admin → Magazine → Trash (plan v3.3 §10.7): removed issues and replaced sets of pages, kept 30 days.
 * Restore brings an issue back as a Draft (or an old set of pages back as the upload in progress); "Delete
 * forever" needs the words DELETE FOREVER typed.
 */
import { useState } from "react";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/hooks/core/use-toast";
import { PURGE_WORDS, purgeTrash, restoreTrash } from "@/lib/magazine/api";
import { formatBytes, trashBytes } from "@/lib/magazine/sizes";
import type { MagazineTrashRow } from "@/lib/magazine/types";

const KIND_LABEL = { issue: "Whole issue", version: "Replaced set of pages" } as const;

export default function TrashTab({ rows, onChanged }: { rows: MagazineTrashRow[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [purging, setPurging] = useState<MagazineTrashRow | null>(null);
  const [typed, setTyped] = useState("");

  const restore = async (r: MagazineTrashRow) => {
    setBusy(r.id);
    try {
      await restoreTrash(r.id);
      toast({ title: "Restored", description: r.kind === "issue" ? "The issue is back as a Draft. Check it, then Publish." : "The old pages are back as the upload in progress. Check them, then Publish." });
      onChanged();
    } catch (e) {
      toast({ title: "Could not restore", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const purge = async () => {
    const r = purging;
    if (!r || typed !== PURGE_WORDS) return;
    setBusy(r.id);
    try {
      const ans = await purgeTrash(r.id);
      toast({ title: "Deleted forever", description: `${ans.deleted} files removed from the file store.` });
      setPurging(null);
      setTyped("");
      onChanged();
    } catch (e) {
      toast({ title: "Could not delete", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const total = rows.reduce((a, r) => a + trashBytes(r.kind, r.snapshot), 0);

  if (rows.length === 0) {
    return <Panel className="p-10 text-center text-sm text-muted-foreground">Trash is empty.</Panel>;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Items stay here for 30 days, then are deleted for good. Trash uses {formatBytes(total)} of file space.
      </p>
      <Panel className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Issue</TableHead>
              <TableHead>What</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead>Removed</TableHead>
              <TableHead>Deleted for good after</TableHead>
              <TableHead className="w-64" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.snapshot?.issue?.title || "(no title)"}</TableCell>
                <TableCell>
                  {KIND_LABEL[r.kind]}
                  {r.kind === "version" && <span className="text-muted-foreground"> · {r.snapshot?.pages?.length ?? 0} pages</span>}
                  {!r.moved_at && <div className="text-xs text-muted-foreground">Files are moved to Trash after {new Date(r.move_after).toLocaleString()}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatBytes(trashBytes(r.kind, r.snapshot))}</TableCell>
                <TableCell className="text-sm">{new Date(r.removed_at).toLocaleString()}</TableCell>
                <TableCell className="text-sm">{new Date(r.purge_after).toLocaleDateString()}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => restore(r)}>
                      {busy === r.id ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => { setPurging(r); setTyped(""); }}>
                      <Trash2 /> Delete forever
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>

      <AlertDialog open={purging !== null} onOpenChange={(o) => { if (!o) { setPurging(null); setTyped(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete forever?</AlertDialogTitle>
            <AlertDialogDescription>
              “{purging?.snapshot?.issue?.title || "This item"}” ({purging ? KIND_LABEL[purging.kind].toLowerCase() : ""}) and its files will be
              removed for good. This cannot be undone. Type {PURGE_WORDS} to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="magazine-purge-words">Type {PURGE_WORDS}</Label>
            <Input id="magazine-purge-words" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={typed !== PURGE_WORDS || busy !== null}
              onClick={(e) => { e.preventDefault(); void purge(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
