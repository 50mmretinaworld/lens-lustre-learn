/**
 * MENTIONS IN POST CAPTIONS — composer-side state (1053 headline item).
 *
 * Owner: "typing @name in a post caption tags a member, like comments do."
 *
 * Comments use react-mentions, which swaps the field for its own textarea.
 * The post composer's textarea CANNOT be swapped: its over-limit highlight
 * overlay and auto-grow are owner-approved behavior tied to the plain
 * <Textarea> ("never break what works"). So captions keep the plain textarea
 * and this hook adds the Instagram-style part on top:
 *
 *   type "@par…"  → member dropdown appears under the box
 *   pick a member → "@Partha Dalal " is inserted as plain visible text and
 *                   the member's id is remembered
 *   press Post    → convert() turns every picked "@Name" into the same
 *                   `@[Name](id)` markup comments store, which Caption.tsx /
 *                   RichContentRenderer already renders as a profile link
 *
 * Only PICKED names convert — a hand-typed "@Partha Dalal" stays plain text,
 * because guessing which member was meant could tag the wrong person.
 * (Rule and edge cases live in src/lib/captionMentions.ts with tests.)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { profilesPublic } from "@/lib/profilesPublic";
import {
  activeMentionQuery,
  applyCaptionMentions,
  type PickedMention,
} from "@/lib/captionMentions";
import { logger } from "@/lib/logger";
import { groupMentionOptions } from "@/lib/groupMentions";
import { toast } from "@/hooks/core/use-toast";
import { refreshGroupMentions } from "@/lib/groupMentionsLoad";
import { displayName } from "@/lib/displayName";
import { editableText } from "@/lib/editableMemberTextLazy";

export interface MentionSuggestion {
  id: string;
  display: string;
  avatar_url: string | null;
  /** @followers / @all (src/lib/groupMentions.ts). */
  group?: boolean;
  hint?: string;
  /** Today's allowance used up (groupMentionOptions): greyed, never inserted. */
  usedUp?: boolean;
}

interface Options {
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  value: string;
  setValue: (v: string) => void;
  /** Composer caps auto-grow at 440px; keep the splice consistent with it. */
  maxAutoGrowPx?: number;
}

export function useCaptionMentions({ textareaRef, value, setValue, maxAutoGrowPx = 440 }: Options) {
  const [active, setActive] = useState<{ query: string; start: number } | null>(null);
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
  const [focusIdx, setFocusIdx] = useState(0);
  const pickedRef = useRef<PickedMention[]>([]);

  /** Re-read the caret and decide whether an "@query" is being typed. */
  const refresh = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setActive(activeMentionQuery(el.value, el.selectionStart ?? el.value.length));
  }, [textareaRef]);

  // Fetch suggestions for the active query — debounced, stale-proof, and only
  // for a non-empty query (same behavior as the comment box: nothing shows
  // until you start typing a name).
  useEffect(() => {
    const q = active?.query?.trim() ?? "";
    let cancelled = false;
    if (!active) {
      setSuggestions([]);
      setFocusIdx(0);
      return;
    }
    if (!q) {
      // Just "@": the group tags (when the server offers them) are the whole list.
      setSuggestions(groupMentionOptions(""));
      setFocusIdx(0);
      void refreshGroupMentions().then(() => {
        if (!cancelled) setSuggestions(groupMentionOptions(""));
      });
      return () => {
        cancelled = true;
      };
    }
    const t = setTimeout(async () => {
      const startedAt = Date.now();
      await refreshGroupMentions();
      const groups = groupMentionOptions(q);
      const { data, error } = await profilesPublic()
        .select("id, full_name, avatar_url, custom_url")
        .ilike("full_name", `%${q}%`)
        .limit(6);
      if (cancelled) return;

      if (error) {
        // The box must keep working even when the lookup fails: an empty
        // dropdown is a degraded feature, a thrown error is a broken composer.
        logger.warn({
          code: "UI-8002",
          event: "MENTION_SEARCH_FAILED",
          fn: "useCaptionMentions.fetchSuggestions",
          file: "src/hooks/feed/useCaptionMentions.ts",
          message: "Searching members for a caption @mention.",
          reason: `The profiles lookup failed: ${error.message}`,
          expected: "Up to 6 matching members",
          actual: `error ${(error as any).code ?? "unknown"}`,
          nextStep:
            "Check the profiles_public view and the member's connection. The composer stays usable; only the dropdown is empty.",
          durationMs: Date.now() - startedAt,
          detail: { queryLength: q.length },
        });
        setSuggestions([]);
        setFocusIdx(0);
        return;
      }

      setSuggestions([
        ...groups,
        ...((data as any[]) || []).map((u) => ({
          id: u.id,
          display: displayName(u.full_name),
          avatar_url: u.avatar_url,
        })),
      ]);
      setFocusIdx(0);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [active?.query]);

  const open = active !== null && suggestions.length > 0;

  /** Insert the picked member's name at the "@query" and remember the id. */
  const pick = useCallback(
    (s: MentionSuggestion) => {
      const el = textareaRef.current;
      if (!el || !active) return;
      // A used-up @all / @followers is listed greyed with its reason, never inserted.
      if (s.usedUp) {
        toast({ description: `${s.display} is used up for today — you can use it again tomorrow.` });
        return;
      }
      const caret = el.selectionStart ?? value.length;
      const before = value.slice(0, active.start);
      const after = value.slice(caret);
      // A group tag is stored by its bare name ("all"), shown as "@all".
      const name = s.group ? s.display.replace(/^@/, "") : s.display;
      const inserted = `@${name} `;
      const next = before + inserted + after;
      setValue(next);
      pickedRef.current = [...pickedRef.current, { display: name, id: s.id }];
      logger.debug({
        code: "UI-8001",
        event: "CAPTION_MENTION_PICKED",
        fn: "useCaptionMentions.pick",
        file: "src/hooks/feed/useCaptionMentions.ts",
        message: "Member chose someone from the caption @mention list.",
        reason: "A picked name is the only thing that becomes a real tag.",
        expected: "The name inserted and its id remembered for conversion",
        actual: `${pickedRef.current.length} pick(s) held for this caption`,
        recordId: s.id,
      });
      setActive(null);
      setSuggestions([]);
      requestAnimationFrame(() => {
        const node = textareaRef.current;
        if (!node) return;
        node.focus();
        const pos = (before + inserted).length;
        node.setSelectionRange(pos, pos);
        node.style.height = "auto";
        node.style.height = Math.min(node.scrollHeight, maxAutoGrowPx) + "px";
      });
    },
    [textareaRef, active, value, setValue, maxAutoGrowPx],
  );

  /** Keyboard on the textarea while the dropdown is open. */
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!open) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIdx((i) => (i + 1) % suggestions.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(suggestions[focusIdx]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        setActive(null);
        setSuggestions([]);
      }
    },
    [open, suggestions, focusIdx, pick],
  );

  /** Visible text → stored markup. Call at submit time. */
  const convert = useCallback(
    (text: string) => applyCaptionMentions(text, pickedRef.current),
    [],
  );

  /** After a successful post: forget the picks with the cleared caption. */
  const reset = useCallback(() => {
    pickedRef.current = [];
    setActive(null);
    setSuggestions([]);
    setFocusIdx(0);
  }, []);

  /**
   * Stored text → what the box should show ("@Name", names from the profile);
   * the picks to turn it back into tags are held for convert(). For a resumed
   * draft: never the stored @[Name](id) form in the box (src/lib/editableMemberText.ts).
   */
  const load = useCallback(async (stored: string | null | undefined): Promise<string> => {
    const { loadEditableText } = await editableText();
    const editable = await loadEditableText(stored);
    pickedRef.current = editable.picks;
    return editable.text;
  }, []);

  return { open, suggestions, focusIdx, setFocusIdx, refresh, pick, onKeyDown, convert, reset, load };
}
