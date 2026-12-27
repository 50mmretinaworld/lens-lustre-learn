import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/core/use-toast";
import { Download, Loader2, Database, Clock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { backupAgeDays, BACKUP_WARN_DAYS } from "@/lib/admin/workDesk";
import { useQueryClient } from "@tanstack/react-query";
import { ADMIN_WORK_KEY } from "@/hooks/admin/useAdminWork";

export default function DatabaseBackup() {
  const [exporting, setExporting] = useState(false);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [known, setKnown] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    supabase
      .from("site_settings")
      .select("value")
      .eq("key", "last_db_backup")
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) return;
        setKnown(true);
        const at = (data?.value as { timestamp?: unknown } | null | undefined)?.timestamp;
        if (typeof at === "string") setLastBackup(at);
      });
  }, []);

  const exportDB = async () => {
    setExporting(true);

    try {
      // Use server-side edge function for secure export with audit logging
      const { data, error } = await supabase.functions.invoke("admin-export-db", {});

      if (error) throw error;

      // data is the SQL string
      const sqlContent = typeof data === "string" ? data : JSON.stringify(data);
      const blob = new Blob([sqlContent], { type: "application/sql" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `backup_${new Date().toISOString().slice(0, 10)}.sql`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setLastBackup(new Date().toISOString());
      void qc.invalidateQueries({ queryKey: ADMIN_WORK_KEY });      // the red number goes away at once
      toast({ title: "Backup downloaded", description: "Server-side export completed with audit trail." });
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    }

    setExporting(false);
  };

  const days = backupAgeDays(lastBackup);
  const old = known && (days === null || days > BACKUP_WARN_DAYS);

  return (
    <div className="border border-border rounded-md overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-card/50">
        <Database className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-medium">
          Database Backup
        </h3>
      </div>
      <div className="p-6 space-y-4">
        {old && (
          <div role="alert" data-testid="backup-warning" className="rounded-xl border border-destructive bg-destructive/10 p-4 text-sm">
            <p className="font-semibold">{days === null ? "There is no backup yet." : `Your last backup is ${days} days old.`}</p>
            <p>Make a new one now. It takes a few minutes.</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground leading-relaxed">
          Export all database tables as a SQL file via secure server-side process. All exports are audit-logged with admin identity and timestamp.
        </p>

        <div className="flex items-center gap-2 text-[10px] text-primary">
          <ShieldCheck className="h-3 w-3" />
          <span >Server-side export with audit trail</span>
        </div>

        <Button variant="outline"
          onClick={exportDB}
          disabled={exporting}
          className="gap-2 border-primary bg-primary/10 text-primary text-sm hover:text-primary"
        >
          {exporting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
          {exporting ? "Exporting..." : "Download SQL Backup"}
        </Button>

        {lastBackup && (
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <Clock className="h-3 w-3" />
            <span>Last backup: {new Date(lastBackup).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
          </div>
        )}

        <p className="text-[10px] text-muted-foreground">
          <strong className="text-foreground">Note:</strong> Exports up to 10,000 rows per table. All exports are verified server-side with admin authentication and logged to the audit trail.
        </p>
      </div>
    </div>
  );
}
