import { AlertTriangle, Play } from "lucide-react";
import { useT } from "@/i18n/I18nContext";
import { Button } from "@/components/ui/button";

interface StartRoundDialogProps {
  roundName: string;
  totalImages: number;
  onConfirm: () => void;
  onCancel: () => void;
}

const StartRoundDialog = ({ roundName, totalImages, onConfirm, onCancel }: StartRoundDialogProps) => {
  const t = useT();
  return (
    <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-xl shadow-2xl max-w-md w-full p-6 space-y-5">
        <div className="text-center">
          <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
            <Play className="h-6 w-6 text-primary" />
          </div>
          <h2 className="text-lg font-medium">
            Start {roundName} Judging?
          </h2>
          <p className="text-sm text-muted-foreground mt-2">
            You are about to begin judging <strong className="text-foreground">{totalImages}</strong> images in this round.
          </p>
        </div>

        <div className="bg-muted/30 border border-border rounded-lg p-3 space-y-1.5">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0 mt-0.5" />
            <div className="text-[11px] text-muted-foreground">
              <p>Images will be shown one at a time. Your progress is saved automatically — you can stop and resume anytime.</p>
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <Button
            variant="outline"
            onClick={onCancel}
            className="flex-1 text-xs"
          >
            {t("common.cancel")}
          </Button>
          <Button
            onClick={onConfirm}
            className="flex-1 gap-2 text-xs font-semibold"
          >
            <Play className="h-3.5 w-3.5" />
            {t("jg.startJudging")}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default StartRoundDialog;
