/**
 * Super-admin-only toggle to reveal judge identities in admin audit views.
 * Toggling writes an audit log entry via setJudgeReveal().
 */
import { Eye, EyeOff, ShieldAlert } from "lucide-react";
import { useJudgeReveal, setJudgeReveal } from "@/lib/judgeAnonymizer";
import { useUserRoles } from "@/hooks/profile/useUserRoles";
import { useAuth } from "@/hooks/core/useAuth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const JudgeRevealToggle = () => {
  const { user } = useAuth();
  const { hasRole } = useUserRoles();
  const reveal = useJudgeReveal();

  if (!hasRole("admin")) return null;

  return (
    <Button variant="outline" size="sm"
      type="button"
      onClick={() => setJudgeReveal(!reveal, user?.id)}
      className={cn("h-7 gap-1.5 px-2 text-xs", reveal ? "border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10 hover:text-destructive" : "text-muted-foreground hover:border-primary/40 hover:text-primary")}
      title={reveal ? "Identities visible — click to anonymize" : "Identities anonymized — click to reveal (audited)"}
    >
      {reveal ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
      {reveal ? (
        <span className="flex items-center gap-1">
          <ShieldAlert className="h-2.5 w-2.5" /> Identities revealed
        </span>
      ) : (
        <span>Anonymized</span>
      )}
    </Button>
  );
};

export default JudgeRevealToggle;
