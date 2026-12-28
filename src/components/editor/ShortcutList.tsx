/** Every keyboard shortcut of the editor, in one list (Ctrl+/). */
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const KEYS: [string, string][] = [
  ["Bold, italic, underline", "Ctrl B, Ctrl I, Ctrl U"],
  ["Add a link", "Ctrl K"],
  ["Heading, subheading, text", "Ctrl Alt 2, Ctrl Alt 3, Ctrl Alt 0"],
  ["Undo, redo", "Ctrl Z, Ctrl Y"],
  ["Find and replace", "Ctrl F"],
  ["Focus mode", "Ctrl Shift F"],
  ["Save", "Ctrl S"],
  ["This list", "Ctrl /"],
];
const TYPED: [string, string][] = [
  ["Add anything", "/"],
  ["Heading, subheading", "## or ###, then a space"],
  ["Bulleted, numbered list", "- or 1., then a space"],
  ["Quote", ">, then a space"],
  ["Bold, italic", "**words**, *words*"],
];

const Rows = ({ rows }: { rows: [string, string][] }) => (
  <dl className="divide-y divide-border">
    {rows.map(([what, keys]) => (
      <div key={what} className="flex items-baseline justify-between gap-4 py-2 text-sm">
        <dt className="text-foreground">{what}</dt>
        <dd className="shrink-0 text-right text-muted-foreground">{mac ? keys.replace(/Ctrl/g, "⌘").replace(/Alt/g, "⌥") : keys}</dd>
      </div>
    ))}
  </dl>
);

export default function ShortcutList({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle></DialogHeader>
        <Rows rows={KEYS} />
        <h3 className="mt-2 text-sm font-semibold">Type these in the text</h3>
        <Rows rows={TYPED} />
      </DialogContent>
    </Dialog>
  );
}
