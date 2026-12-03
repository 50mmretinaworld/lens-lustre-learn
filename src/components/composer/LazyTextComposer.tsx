/**
 * THE ONE TEXT BOX, loaded on demand — for screens that are part of the FIRST download
 * (the feed card's inline edit, the post composer). The editor (vendor-lexical.js, ~80 KB gzip)
 * then loads only when a box is actually shown, never with the first page.
 *
 * While it loads (a moment, once per visit — then cached) the same-sized box shows the
 * placeholder, so nothing jumps.
 */
import { forwardRef, lazy, Suspense } from "react";
import type { TextComposerHandle, TextComposerProps } from "@/components/composer/TextComposer";
import { storedToVisible } from "@/lib/composerMarkup";

const TextComposer = lazy(() => import("@/components/composer/TextComposer"));

const LazyTextComposer = forwardRef<TextComposerHandle, TextComposerProps>(function LazyTextComposer(props, ref) {
  const caption = props.variant === "caption";
  const fallback = (
    <div className={`flex-1 min-w-0 text-composer ${props.className ?? ""}`} aria-busy="true">
      <div
        className={caption ? "min-h-[120px] rounded-2xl px-3 py-2.5 text-base text-muted-foreground/60" : "min-h-[36px] rounded-[18px] bg-muted px-4 py-2 text-sm text-muted-foreground"}
        style={{ lineHeight: caption ? "24px" : "20px" }}
      >
        {props.value ? storedToVisible(props.value) : props.placeholder}
      </div>
    </div>
  );
  return (
    <Suspense fallback={fallback}>
      <TextComposer ref={ref} {...props} />
    </Suspense>
  );
});

export default LazyTextComposer;
