/** Admin → Magazine: the table of all issues (plan v3.3 §5): cover, number, title, pages, status, size, last changed. */
import { BookMarked } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { formatBytes } from "@/lib/magazine/sizes";
import type { MagazineIssue } from "@/lib/magazine/types";

export function StatusBadge({ issue }: { issue: Pick<MagazineIssue, "status" | "draft_version" | "live_version"> }) {
  if (issue.status === "published") {
    return (
      <span className="inline-flex flex-wrap gap-1">
        <Badge>Published</Badge>
        {issue.draft_version && <Badge variant="outline">New pages waiting</Badge>}
      </span>
    );
  }
  if (issue.status === "trashed") return <Badge variant="destructive">In Trash</Badge>;
  return <Badge variant="secondary">Draft</Badge>;
}

export default function IssuesTable({
  issues,
  sizes,
  onOpen,
}: {
  issues: MagazineIssue[];
  sizes: Map<string, number>;
  onOpen: (id: string) => void;
}) {
  if (issues.length === 0) {
    return (
      <Panel className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
        <BookMarked className="h-6 w-6" aria-hidden />
        No issues yet. Press “New issue” to make the first one.
      </Panel>
    );
  }
  return (
    <Panel className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-16">Cover</TableHead>
            <TableHead className="w-20">Number</TableHead>
            <TableHead>Title</TableHead>
            <TableHead className="w-20 text-right">Pages</TableHead>
            <TableHead className="w-36">Status</TableHead>
            <TableHead className="w-24 text-right">Size</TableHead>
            <TableHead className="w-44">Last changed</TableHead>
            <TableHead className="w-20" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {issues.map((i) => {
            const cover = mediaUrlFor(i.cover_key);
            const pages = i.page_count ?? i.draft_expected_pages;
            return (
              <TableRow key={i.id}>
                <TableCell>
                  {cover ? (
                    <OptimizedImage src={cover} alt="" className="h-14 w-11 rounded-md border border-border object-cover" />
                  ) : (
                    <div className="h-14 w-11 rounded-md border border-dashed border-border" aria-hidden />
                  )}
                </TableCell>
                <TableCell className="tabular-nums">{i.issue_number ?? "—"}</TableCell>
                <TableCell>
                  <div className="font-medium">{i.title}</div>
                  {i.issue_label && <div className="text-xs text-muted-foreground">{i.issue_label}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{pages ?? "—"}</TableCell>
                <TableCell><StatusBadge issue={i} /></TableCell>
                <TableCell className="text-right tabular-nums">{formatBytes(sizes.get(i.id) ?? 0)}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{new Date(i.updated_at).toLocaleString()}</TableCell>
                <TableCell>
                  <Button size="sm" variant="outline" onClick={() => onOpen(i.id)}>Open</Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Panel>
  );
}
