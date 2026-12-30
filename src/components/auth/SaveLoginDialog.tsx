import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/I18nContext";

interface Props {
  open: boolean;
  name: string;
  avatarUrl: string | null;
  busy?: boolean;
  onChoose: (save: boolean) => void;
  onCancel: () => void;
}

/** Asked at Logout. Nothing is ever saved without this answer. */
export function SaveLoginDialog({ open, name, avatarUrl, busy = false, onChoose, onCancel }: Props) {
  const t = useT();
  const initials = name.split(" ").filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o && !busy) onCancel(); }}>
      <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm gap-5 rounded-xl bg-card" data-testid="save-login-dialog">
        <div className="flex flex-col items-center gap-3 text-center">
          <Avatar className="h-16 w-16 ring-2 ring-primary/20">
            <AvatarImage src={avatarUrl ?? undefined} alt="" className="object-cover" />
            <AvatarFallback className="bg-primary/10 text-lg font-semibold text-primary">{initials}</AvatarFallback>
          </Avatar>
          <AlertDialogTitle>{t("auth.savedAsk")}</AlertDialogTitle>
          <AlertDialogDescription>{t("auth.savedHint")}</AlertDialogDescription>
        </div>
        <div className="-mb-2 flex flex-col gap-2">
          <Button type="button" size="lg" disabled={busy} onClick={() => onChoose(true)}>{t("auth.savedYes")}</Button>
          <Button type="button" size="lg" variant="outline" disabled={busy} onClick={() => onChoose(false)}>{t("auth.savedNo")}</Button>
          <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={onCancel}>{t("common.cancel")}</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
