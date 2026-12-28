/** The parts every block uses while writing: is it selected, change it, remove it, and the small bar of buttons. */
import { type ReactNode } from "react";
import { $getNodeByKey, type LexicalNode } from "lexical";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import { ArrowDown, ArrowUp, type LucideIcon } from "lucide-react";
import { stepBlock } from "@/components/editor/photoMoves";
import { cn } from "@/lib/utils";

export function useBlock(nodeKey: string) {
  const [editor] = useLexicalComposerContext();
  const [selected, setSelected, clear] = useLexicalNodeSelection(nodeKey);
  return {
    editor,
    selected,
    select: () => { if (!selected) { clear(); setSelected(true); } },
    change: (fn: (n: LexicalNode) => void) => editor.update(() => { const n = $getNodeByKey(nodeKey); if (n) fn(n); }),
    remove: () => editor.update(() => { $getNodeByKey(nodeKey)?.remove(); }),
  };
}

export function BarButton({ icon: Icon, label, on, onClick, children }: { icon?: LucideIcon; label: string; on?: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    <button
      type="button" title={label} aria-label={label} aria-pressed={on}
      onMouseDown={(e) => e.preventDefault()} onClick={onClick}
      className={cn("inline-flex h-8 min-w-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-1.5 text-xs font-medium transition-colors", on ? "bg-primary/15 text-primary" : "text-foreground/80 hover:bg-muted")}
    >
      {Icon ? <Icon className="h-4 w-4" /> : children}
    </button>
  );
}

export const Bar = ({ children }: { children: ReactNode }) => (
  <div data-block-bar className="absolute left-1/2 top-2 z-10 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-popover p-1 font-sans shadow-lg scrollbar-hide">
    {children}
  </div>
);
export const Line = () => <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />;
export const ring = (on: boolean) => cn("rounded-lg transition-shadow", on ? "ring-2 ring-primary ring-offset-4 ring-offset-background" : "hover:ring-1 hover:ring-border hover:ring-offset-4 hover:ring-offset-background");

/** Up and down, for phones and for people who do not drag. */
export function MoveButtons({ nodeKey }: { nodeKey: string }) {
  const [editor] = useLexicalComposerContext();
  return (
    <>
      <BarButton icon={ArrowUp} label="Move up" onClick={() => stepBlock(editor, nodeKey, true)} />
      <BarButton icon={ArrowDown} label="Move down" onClick={() => stepBlock(editor, nodeKey, false)} />
    </>
  );
}
