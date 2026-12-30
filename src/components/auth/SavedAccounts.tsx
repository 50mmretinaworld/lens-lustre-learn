import { Loader2, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import MemberName from "@/components/MemberName";
import { useT } from "@/i18n/I18nContext";
import type { SavedLogin } from "@/lib/savedLogins";

const initialsOf = (name: string) =>
  name.split(" ").filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2);

interface Props {
  accounts: SavedLogin[];
  busyId?: string | null;
  onContinue: (a: SavedLogin) => void;
  onRemove: (a: SavedLogin) => void;
  onUseAnother: () => void;
}

/** The sign-in page when this device remembers someone: photo, name, one tap. */
export function SavedAccounts({ accounts, busyId = null, onContinue, onRemove, onUseAnother }: Props) {
  const t = useT();
  const one = accounts.length === 1 ? accounts[0] : null;
  return (
    <div className="space-y-4" data-testid="saved-accounts">
      {one ? (
        <>
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <Avatar className="h-24 w-24 ring-2 ring-primary/20">
              <AvatarImage src={one.avatarUrl ?? undefined} alt="" className="object-cover" />
              <AvatarFallback className="bg-primary/10 text-2xl font-semibold text-primary">{initialsOf(one.name)}</AvatarFallback>
            </Avatar>
            <span className="max-w-full break-words text-lg font-semibold text-foreground"><MemberName userId={one.userId} name={one.name} /></span>
          </div>
          <button
            type="button"
            onClick={() => onContinue(one)}
            disabled={!!busyId}
            className="flex w-full items-center justify-center gap-3 bg-primary py-3.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busyId === one.userId && <Loader2 className="h-4 w-4 animate-spin" />} {t("auth.savedContinue")}
          </button>
        </>
      ) : (
        <ul className="divide-y divide-border border border-border">
          {accounts.map((a) => (
            <li key={a.userId} className="flex items-center">
              <button
                type="button"
                onClick={() => onContinue(a)}
                disabled={!!busyId}
                className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-primary/5 disabled:opacity-50"
              >
                <Avatar className="h-12 w-12">
                  <AvatarImage src={a.avatarUrl ?? undefined} alt="" className="object-cover" />
                  <AvatarFallback className="bg-primary/10 text-sm font-semibold text-primary">{initialsOf(a.name)}</AvatarFallback>
                </Avatar>
                <span className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-semibold text-foreground"><MemberName userId={a.userId} name={a.name} /></span>
                {busyId === a.userId && <Loader2 className="h-4 w-4 animate-spin" />}
              </button>
              <button
                type="button"
                onClick={() => onRemove(a)}
                aria-label={`${t("auth.savedRemove")}: ${a.name}`}
                className="flex h-12 w-12 shrink-0 items-center justify-center text-muted-foreground hover:text-destructive"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onUseAnother}
        className="w-full border border-border py-3.5 text-sm font-medium text-foreground transition-colors hover:bg-primary/5"
      >
        {t("auth.savedAnother")}
      </button>
      {one && (
        <p className="text-center text-xs text-muted-foreground">
          {t("auth.savedNotYou")}{" "}
          <button type="button" onClick={() => onRemove(one)} className="tap-44 text-primary underline underline-offset-2">
            {t("auth.savedRemove")}
          </button>
        </p>
      )}
    </div>
  );
}
