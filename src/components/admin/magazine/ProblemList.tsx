/** The problem list after "Check files on server" or "Publish" — shown exactly as the server returned it. */
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Panel } from "@/components/ui/page-kit";

export interface CheckResult {
  title: string;
  ok: boolean;
  lines: string[];
  at: string;
}

export default function ProblemList({ result }: { result: CheckResult | null }) {
  if (!result) return null;
  return (
    <Panel className={result.ok ? "border-primary/40 p-4" : "border-destructive/40 p-4"}>
      <div className="flex items-center gap-2 text-sm font-medium" role="status">
        {result.ok ? <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden /> : <AlertTriangle className="h-4 w-4 text-destructive" aria-hidden />}
        <span>{result.title}</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">{new Date(result.at).toLocaleTimeString()}</span>
      </div>
      {result.lines.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-6 text-sm" data-testid="magazine-problems">
          {result.lines.map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      )}
    </Panel>
  );
}
