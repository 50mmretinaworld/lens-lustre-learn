import { useState } from "react";
import { Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/core/useAuth";
import { useT } from "@/i18n/I18nContext";
import ReportMemberDialog from "@/components/moderation/ReportMemberDialog";

/** "Report" beside "Block" on a member's profile. */
export default function ReportMemberButton({ targetUserId, targetName }: { targetUserId: string; targetName: string | null }) {
  const { user } = useAuth();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!user || user.id === targetUserId) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="gap-1.5 text-xs" onClick={() => setOpen(true)} data-testid="menu-report">
        <Flag className="h-3 w-3" />{t("report.member.menu", "Report")}
      </Button>
      <ReportMemberDialog target={open ? { id: targetUserId, name: targetName ?? "" } : null} onClose={() => setOpen(false)} />
    </>
  );
}
