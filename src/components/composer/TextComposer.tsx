/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE TEXT BOX — every place a member writes text that can carry tags.
 *
 * Owner, 3 Dec 2026: "I want it like Meta, exactly, all over the site, one single
 * method … you always build without central control, that is why it always breaks."
 *
 * What it was: react-mentions — a TRANSPARENT textarea (where the caret, selection and
 * Backspace act) over a DRAWN copy of the text (so a name can be blue). Two layers that
 * had to agree on every line break, and a library that rebuilt the stored text from the
 * caret it REMEMBERED. Measured on staging 3 Dec: a browser-made replacement (spell-check,
 * autocorrect, phone keyboard) garbled the text 6 times out of 6.
 *
 * What it is now: Lexical — the editor Meta wrote and uses for Facebook's own composers.
 * ONE layer: the text on screen IS the text. A tagged name is ONE block (TagNode, "token"
 * mode) — the caret cannot enter it, Backspace takes it whole. The editor reads the
 * browser's own input events, so there is nothing to guess.
 *
 *   value / onChange   the stored text, unchanged format: plain text + @[Name](id) tags
 *                      (src/lib/composerMarkup.ts — through the ONE tag parser)
 *   @ list             one list for the whole site: @followers / @all on top (what the
 *                      server allows today), then members by name
 *   Enter              desktop: posts (Shift+Enter = new line) · phone: new line
 *
 * Guarded by src/components/__tests__/OneTextBox.test.ts (no other tag box may exist)
 * and walked by tools/uishot/textbox-stress.mjs on the real site.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  $createLineBreakNode, $createParagraphNode, $createTextNode, $getRoot, $getSelection, $isElementNode, $isLineBreakNode, $isParagraphNode, $isRangeSelection,
  COMMAND_PRIORITY_HIGH, COMMAND_PRIORITY_LOW, KEY_ENTER_COMMAND, type EditorState, type LexicalEditor, type LexicalNode, type TextNode,
} from "lexical";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { LexicalTypeaheadMenuPlugin, MenuOption, useBasicTypeaheadTriggerMatch } from "@lexical/react/LexicalTypeaheadMenuPlugin";
import { Send } from "lucide-react";
import AutoBadge from "@/components/AutoBadge";
import OptimizedImage from "@/components/OptimizedImage";
import GroupMentionRow from "@/components/GroupMentionRow";
import { TagNode, $createTagNode, $isTagNode } from "@/components/composer/TagNode";
import { piecesToStored, storedToPieces, type ComposerPiece } from "@/lib/composerMarkup";
import { groupMentionOptions } from "@/lib/groupMentions";
import { refreshGroupMentions } from "@/lib/groupMentionsLoad";
import { activeHashtagQuery } from "@/lib/captionHashtags";
import { profilesPublic } from "@/lib/profilesPublic";
import { displayName } from "@/lib/displayName";
import { toast } from "@/hooks/core/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { logger } from "@/lib/logger";
import { OverflowNode } from "@lexical/overflow";
import { CharacterLimitPlugin } from "@lexical/react/LexicalCharacterLimitPlugin";

/* ── The @ list's size: a whole number of rows (Owner, Android 1.2.18: rows were cut). ── */
/** `w-7 h-7` avatar in a row. */
const SUGGESTION_AVATAR_PX = 28;
/** Row padding, top and bottom. */
const SUGGESTION_ROW_PADDING_Y_PX = 8;
/** 28 + 8 + 8 = 44. */
export const SUGGESTION_ROW_HEIGHT_PX = SUGGESTION_AVATAR_PX + SUGGESTION_ROW_PADDING_Y_PX * 2;
/** Whole rows visible before the list scrolls. Never a fraction. */
export const SUGGESTION_ROWS_VISIBLE = 4;
/** The list's 1px border counts (border-box). */
const SUGGESTION_LIST_BORDER_PX = 1;
/** 4 × 44 + 2 = 178: exactly four whole rows of content. */
export const SUGGESTION_LIST_MAX_HEIGHT_PX = SUGGESTION_ROW_HEIGHT_PX * SUGGESTION_ROWS_VISIBLE + SUGGESTION_LIST_BORDER_PX * 2;

/** The text's geometry: 20px lines, 8px padding → 36px at one line; grows to 5 lines (116px) then scrolls. */
export const TEXT_LAYER_PX = { lineHeight: 20, padY: 8, padLeft: 16, padRightWithSend: 44 } as const;
const MAX_BOX_PX = TEXT_LAYER_PX.lineHeight * 5 + TEXT_LAYER_PX.padY * 2;

export interface TextComposerHandle {
  /** Focus the box with the caret after the last character. */
  focusEnd: () => void;
  focus: () => void;
  /** Insert text at the caret (replacing a selection) — e.g. an emoji picked from a panel. */
  insertText: (text: string) => void;
}

export interface TextComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  showSendButton?: boolean;
  autoFocus?: boolean;
  /**
   * "comment" (default): the round 36px pill that grows to 5 lines, Enter posts on a desktop.
   * "caption": a post's caption — 3 lines tall, grows to `maxHeightPx`, Enter is always a new
   * line (posting is the Post button), # suggestions on, over-the-limit text highlighted.
   * "message": a chat box — no tags, no # list, Enter sends on every device (Shift+Enter = new line),
   * the chat draws its own send button; transparent, 15px text, grows to 128px.
   */
  variant?: "comment" | "caption" | "message";
  /** Caption only: the tallest the box grows before it scrolls (web 280, app sheet 440). */
  maxHeightPx?: number;
  /** "float" (default): the @/# list floats above or below the box. "inline": it takes real space under the box, pushing
   *  buttons below it down instead of covering them (edit-in-place, dialogs). */
  listPlacement?: "float" | "inline";
  /** The box's accessible name when it differs from the placeholder (F-D3-10: a placeholder vanishes; the name must not). */
  ariaLabel?: string;
  /** data-testid on the editable field (tests and screenshot tools). */
  testId?: string;
}

/** The caption look: 16px text (no iPhone focus-zoom), 24px lines, 3 lines minimum. */
/** The chat look: 15px text, 20px lines, sits inside the chat's own rounded bar. */
const MESSAGE_STYLE = { fontSize: 15, lineHeight: "20px", padding: "12px 6px", minHeight: 44, borderRadius: 0, background: "transparent" } as const;
const CAPTION_STYLE = { fontSize: 16, lineHeight: "24px", padding: "10px 12px", minHeight: 120, borderRadius: 16, background: "transparent" } as const;

/* ── stored text ⇄ editor ─────────────────────────────────────────────────── */

function $readStored(): string {
  const pieces: ComposerPiece[] = [];
  const paras = $getRoot().getChildren();
  paras.forEach((para, i) => {
    if (i > 0) pieces.push({ kind: "text", text: "\n" });
    if (!$isParagraphNode(para)) { pieces.push({ kind: "text", text: para.getTextContent() }); return; }
    const walk = (nodes: LexicalNode[]) => {
      for (const n of nodes) {
        if ($isTagNode(n)) pieces.push({ kind: "tag", id: n.getTagId(), name: n.getTextContent() });
        else if ($isLineBreakNode(n)) pieces.push({ kind: "text", text: "\n" });
        else if ($isElementNode(n)) walk(n.getChildren()); // e.g. the over-the-limit highlight wraps text AND tags
        else pieces.push({ kind: "text", text: n.getTextContent() });
      }
    };
    walk(para.getChildren());
  });
  return piecesToStored(pieces);
}

function $writeStored(stored: string) {
  const root = $getRoot();
  root.clear();
  const para = $createParagraphNode();
  for (const p of storedToPieces(stored)) {
    if (p.kind === "tag") { para.append($createTagNode(p.name, p.id)); continue; }
    p.text.split("\n").forEach((line, i) => {
      if (i > 0) para.append($createLineBreakNode());
      if (line) para.append($createTextNode(line));
    });
  }
  root.append(para);
}

/* ── the @ list ───────────────────────────────────────────────────────────── */

class TagOption extends MenuOption {
  id: string; name: string; avatar: string | null; group: boolean; hint?: string; usedUp?: boolean;
  constructor(o: { id: string; name: string; avatar?: string | null; group?: boolean; hint?: string; usedUp?: boolean }) {
    super(o.id);
    this.id = o.id; this.name = o.name; this.avatar = o.avatar ?? null; this.group = !!o.group; this.hint = o.hint; this.usedUp = o.usedUp;
  }
}

function useTagOptions(query: string | null): TagOption[] {
  const [options, setOptions] = useState<TagOption[]>([]);
  useEffect(() => {
    if (query === null) { setOptions([]); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      await refreshGroupMentions();
      const groups = groupMentionOptions(query).map((g) => new TagOption({ id: g.id, name: g.display, group: true, hint: g.hint, usedUp: g.usedUp }));
      if (!query.trim()) { if (live) setOptions(groups); return; }
      const { data } = await profilesPublic().select("id, full_name, avatar_url, custom_url").ilike("full_name", `%${query.trim()}%`).limit(6);
      const people = (data || []).map((u: { id: string; full_name: string | null; avatar_url: string | null }) =>
        new TagOption({ id: u.id, name: displayName(u.full_name), avatar: u.avatar_url }));
      if (live) setOptions([...groups, ...people]);
    }, 120);
    return () => { live = false; window.clearTimeout(t); };
  }, [query]);
  return options;
}

/** Open the list upward only when four whole rows fit between the box and whatever clips it (the thread, the dialog, the screen). */
function roomAbove(el: HTMLElement | null): boolean {
  if (!el) return true;
  let clipTop = 0;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === "auto" || oy === "scroll" || oy === "hidden" || oy === "clip") clipTop = Math.max(clipTop, p.getBoundingClientRect().top);
  }
  return el.getBoundingClientRect().top - clipTop >= SUGGESTION_LIST_MAX_HEIGHT_PX + 8;
}

function TagMenu({ editorBox, inline = false }: { editorBox: React.RefObject<HTMLDivElement | null>; inline?: boolean }) {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const options = useTagOptions(query);
  const trigger = useBasicTypeaheadTriggerMatch("@", { minLength: 0, maxLength: 40, allowWhitespace: true });
  const [above, setAbove] = useState(true);

  const onSelect = useCallback((opt: TagOption, nodeToReplace: TextNode | null, closeMenu: () => void) => {
    if (opt.usedUp) {
      toast({ description: `${opt.name} is used up for today — you can use it again tomorrow.` });
      closeMenu();
      return;
    }
    editor.update(() => {
      const tag = $createTagNode(opt.name, opt.id);
      if (nodeToReplace) nodeToReplace.replace(tag);
      const space = $createTextNode(" ");
      tag.insertAfter(space);
      space.select(1, 1);
      closeMenu();
    });
  }, [editor]);

  return (
    <LexicalTypeaheadMenuPlugin<TagOption>
      onQueryChange={(q) => { setQuery(q); if (q !== null) setAbove(roomAbove(editorBox.current)); }}
      onSelectOption={onSelect}
      triggerFn={trigger}
      options={options}
      commandPriority={COMMAND_PRIORITY_HIGH}
      preselectFirstItem
      menuRenderFn={(_anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        options.length === 0 || !editorBox.current ? null : createPortal(
          <ul
            role="listbox"
            data-composer-list
            className={`${inline ? "relative mt-1 w-full" : "absolute left-0 w-max min-w-[220px] max-w-[min(320px,100%)]"} z-50 overflow-y-auto overflow-x-hidden rounded-lg border border-border bg-popover text-sm shadow-lg`}
            style={{ maxHeight: SUGGESTION_LIST_MAX_HEIGHT_PX, ...(inline ? {} : above ? { bottom: "calc(100% + 4px)" } : { top: "calc(100% + 4px)" }) }}
          >
            {options.map((o, i) => (
              <li
                key={o.key}
                role="option"
                aria-selected={selectedIndex === i}
                data-composer-option
                className={`cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap ${selectedIndex === i ? "bg-accent" : ""}`}
                style={{ padding: `${SUGGESTION_ROW_PADDING_Y_PX}px 12px` }}
                onMouseEnter={() => setHighlightedIndex(i)}
                // pointerdown, not click: on the Android WebView a tap must win the race with the box's
                // blur, or the list closes before the click lands. preventDefault keeps the caret in the box.
                onPointerDown={(e) => { e.preventDefault(); selectOptionAndCleanUp(o); }}
              >
                {o.group ? (
                  <GroupMentionRow id={o.id} display={o.name} hint={o.hint} usedUp={o.usedUp} />
                ) : (
                  <div className="flex min-w-0 items-center gap-2.5">
                    {o.avatar ? <OptimizedImage src={o.avatar} alt="" className="h-7 w-7 rounded-full object-cover" />
                      : <div className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{(o.name || "?")[0]?.toUpperCase()}</div>}
                    <span className="truncate font-medium">{o.name}</span>
                    <AutoBadge userId={o.id} only="verified" />
                  </div>
                )}
              </li>
            ))}
          </ul>,
          editorBox.current,
        )}
    />
  );
}

/* ── the # list (posts only — Owner 2026-08-16 "Post Section Only") ───────── */

type SuggestHashtagsRpc = (fn: "suggest_hashtags", args: { prefix: string; max_results: number }) =>
  Promise<{ data: { tag: string; display_tag: string; unique_user_count: number }[] | null; error: { message: string } | null }>;

class HashOption extends MenuOption {
  tag: string; display: string; count: number;
  constructor(tag: string, display: string, count: number) { super(tag); this.tag = tag; this.display = display; this.count = count; }
}

function HashtagMenu({ editorBox, inline = false }: { editorBox: React.RefObject<HTMLDivElement | null>; inline?: boolean }) {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const [options, setOptions] = useState<HashOption[]>([]);
  const [above, setAbove] = useState(true);
  // The SAME rule the renderer and the database use (src/lib/captionHashtags.ts, unit-tested): every
  // language, digits and "_", up to 60 characters, and a "#" mid-word still starts a tag.
  const trigger = useCallback((text: string) => {
    const m = activeHashtagQuery(text, text.length);
    if (!m || !m.query) return null;
    return { leadOffset: m.start, matchingString: m.query, replaceableString: text.slice(m.start) };
  }, []);
  useEffect(() => {
    const q = query?.trim() ?? "";
    if (!q) { setOptions([]); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      const { data, error } = await (supabase.rpc as unknown as SuggestHashtagsRpc)("suggest_hashtags", { prefix: q, max_results: 5 });
      if (!live) return;
      if (error) {
        logger.warn({ code: "UI-8010", event: "HASHTAG_SUGGEST_FAILED", fn: "HashtagMenu", file: "src/components/composer/TextComposer.tsx",
          message: "Offering existing hashtags while a caption is being written.", reason: `The suggest_hashtags RPC failed: ${error.message}`,
          nextStep: "The member can still type the tag; only the suggestions are missing. Check suggest_hashtags is deployed on this lane." });
        setOptions([]);
        return;
      }
      setOptions((data ?? []).map((h) => new HashOption(h.tag, h.display_tag || h.tag, h.unique_user_count)));
    }, 200);
    return () => { live = false; window.clearTimeout(t); };
  }, [query]);

  const onSelect = useCallback((opt: HashOption, nodeToReplace: TextNode | null, closeMenu: () => void) => {
    editor.update(() => {
      const text = $createTextNode(`#${opt.display} `);
      if (nodeToReplace) nodeToReplace.replace(text);
      text.select(text.getTextContentSize(), text.getTextContentSize());
      closeMenu();
    });
  }, [editor]);

  return (
    <LexicalTypeaheadMenuPlugin<HashOption>
      onQueryChange={(q) => { setQuery(q); if (q !== null) setAbove(roomAbove(editorBox.current)); }}
      onSelectOption={onSelect}
      triggerFn={trigger}
      options={options}
      commandPriority={COMMAND_PRIORITY_HIGH}
      preselectFirstItem
      menuRenderFn={(_anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        options.length === 0 || !editorBox.current ? null : createPortal(
          <ul role="listbox" data-composer-list
            className={`${inline ? "relative mt-1 w-full" : "absolute left-0 w-max min-w-[220px] max-w-[min(320px,100%)]"} z-50 overflow-y-auto overflow-x-hidden rounded-lg border border-border bg-popover text-sm shadow-lg`}
            style={{ maxHeight: SUGGESTION_LIST_MAX_HEIGHT_PX, ...(inline ? {} : above ? { bottom: "calc(100% + 4px)" } : { top: "calc(100% + 4px)" }) }}>
            {options.map((o, i) => (
              <li key={o.key} role="option" aria-selected={selectedIndex === i} data-composer-option
                className={`flex cursor-pointer items-center justify-between gap-3 whitespace-nowrap ${selectedIndex === i ? "bg-accent" : ""}`}
                style={{ padding: `${SUGGESTION_ROW_PADDING_Y_PX + 4}px 12px` }}
                onMouseEnter={() => setHighlightedIndex(i)}
                onPointerDown={(e) => { e.preventDefault(); selectOptionAndCleanUp(o); }}>
                <span className="truncate font-medium">#{o.display}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{o.count}</span>
              </li>
            ))}
          </ul>,
          editorBox.current,
        )}
    />
  );
}

/* ── value in / out, Enter, focus, disabled ───────────────────────────────── */

function Bridge({ value, onChange, onEnter, disabled, autoFocus, handleRef }: {
  value: string; onChange: (v: string) => void; onEnter: (e: KeyboardEvent | null) => boolean; disabled: boolean; autoFocus: boolean;
  handleRef: React.ForwardedRef<TextComposerHandle>;
}) {
  const [editor] = useLexicalComposerContext();
  const last = useRef<string>(value);

  // Parent → box: only when the stored text really differs from what the box last said
  // (a reset after Send, a reply prefill, an edit opening) — never on the member's own typing.
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    editor.update(() => { $writeStored(value); $getRoot().selectEnd(); }, { tag: "composer-external" });
  }, [editor, value]);

  // Box → parent: every change the editor made (typing, paste, delete, spell-check, a picked tag).
  useEffect(() => editor.registerUpdateListener(({ editorState, tags }: { editorState: EditorState; tags: Set<string> }) => {
    if (tags.has("composer-external")) return;
    const stored = editorState.read($readStored);
    if (stored === last.current) return;
    last.current = stored;
    onChange(stored);
  }), [editor, onChange]);

  useEffect(() => editor.registerCommand(KEY_ENTER_COMMAND, (e) => onEnter(e), COMMAND_PRIORITY_LOW), [editor, onEnter]);

  /**
   * MULTI-LINE TEXT ARRIVING IN ONE GO — a phone keyboard's clipboard chip, autofill, an IME, a
   * test's insertText. Measured 3 Dec 2026: into a box that already held text, everything after
   * the first line was DROPPED (the browser's own insertion of "\n" is not something the editor
   * can read back). So such text is inserted by the editor itself, each "\n" as a line break.
   */
  useEffect(() => editor.registerRootListener((root, prev) => {
    const onBefore = (ev: Event) => {
      const e = ev as InputEvent;
      if (e.isComposing || !/^insert(Text|ReplacementText)$/.test(e.inputType)) return;
      const text = e.data ?? e.dataTransfer?.getData("text/plain") ?? null;
      if (!text || !/[\r\n]/.test(text)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      editor.update(() => {
        const sel = $getSelection();
        if ($isRangeSelection(sel)) sel.insertRawText(text.replace(/\r\n?/g, "\n"));
      });
    };
    prev?.removeEventListener("beforeinput", onBefore, true);
    root?.addEventListener("beforeinput", onBefore, true);
    return () => root?.removeEventListener("beforeinput", onBefore, true);
  }), [editor]);
  useEffect(() => { editor.setEditable(!disabled); }, [editor, disabled]);

  useImperativeHandle(handleRef, () => ({
    focusEnd: () => editor.focus(undefined, { defaultSelection: "rootEnd" }),
    focus: () => editor.focus(),
    insertText: (text: string) => editor.update(() => {
      const sel = $getSelection();
      if ($isRangeSelection(sel)) sel.insertText(text);
      else $getRoot().selectEnd().insertText(text);
    }),
  }), [editor]);

  /**
   * A box that opens WITH text (Edit) takes the caret after the last character — the
   * 2026-08-12 fix ("typing went in front"). `caretPlaced` is a release marker:
   * android-build.yml refuses an app bundle without this string. Do not rename it.
   */
  useEffect(() => {
    if (!autoFocus) return;
    const id = requestAnimationFrame(() => {
      editor.focus(() => {
        const el = editor.getRootElement();
        if (el) el.dataset.caretPlaced = "1";
      }, { defaultSelection: "rootEnd" });
    });
    return () => cancelAnimationFrame(id);
  }, [editor, autoFocus]);

  return null;
}

const theme = { paragraph: "composer-p", characterLimit: "composer-over" };

const TextComposer = forwardRef<TextComposerHandle, TextComposerProps>(function TextComposer({
  value, onChange, onSubmit, placeholder = "Write a comment...", disabled = false, maxLength = 2200,
  className = "", showSendButton: sendProp, autoFocus = false, variant = "comment", maxHeightPx = 280, ariaLabel, listPlacement = "float", testId,
}, ref) {
  const caption = variant === "caption";
  const message = variant === "message";
  const showSendButton = sendProp ?? (!caption && !message);
  const box = useRef<HTMLDivElement | null>(null);
  const initial = useRef(value);
  const config = useMemo(() => ({
    namespace: "text-composer",
    nodes: [TagNode, OverflowNode],
    theme,
    editable: !disabled,
    onError: (e: Error) => {
      logger.error({ code: "UI-8013", event: "TEXT_BOX_EDITOR_ERROR", fn: "TextComposer", file: "src/components/composer/TextComposer.tsx",
        message: "The one text box (Lexical) reported an internal error.", reason: e.message,
        expected: "Every edit applies cleanly", actual: "The editor threw while applying an edit",
        nextStep: "Read the reason; the box keeps the last good text. Reproduce with tools/uishot/textbox-stress.mjs." });
    },
    editorState: (editor: LexicalEditor) => { void editor; $writeStored(initial.current); },
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const overLimit = value.length > maxLength;
  const submitBlocked = disabled || overLimit;

  // Posting: one press, never twice (pointerdown and click can both arrive on Android).
  const sentRef = useRef(0);
  const fire = useCallback(() => {
    if (submitBlocked) return;
    const now = Date.now();
    if (now - sentRef.current < 500) return;
    sentRef.current = now;
    onSubmit();
  }, [submitBlocked, onSubmit]);

  // Enter: desktop posts (Shift+Enter = new line); a phone keyboard has no Shift, so there Enter is a new line.
  const isTouch = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const [coarse, setCoarse] = useState(isTouch);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(pointer: coarse)");
    const sync = () => setCoarse(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  const onEnter = useCallback((e: KeyboardEvent | null) => {
    if (caption) return false; // a caption posts with its Post button; Enter is always a new line
    if (message) { if (!e || e.shiftKey || e.isComposing) return false; e.preventDefault(); fire(); return true; } // chat: Enter sends everywhere
    if (!e || e.shiftKey || isTouch()) return false; // let the editor insert a new line
    e.preventDefault();
    fire();
    return true;
  }, [fire, caption, message]);

  const placeholderEl: ReactNode = (
    <div className="pointer-events-none absolute left-0 top-0 select-none truncate text-muted-foreground"
      style={message
        ? { padding: MESSAGE_STYLE.padding, lineHeight: MESSAGE_STYLE.lineHeight, fontSize: MESSAGE_STYLE.fontSize, maxWidth: "100%" }
        : caption
        ? { padding: CAPTION_STYLE.padding, lineHeight: CAPTION_STYLE.lineHeight, fontSize: CAPTION_STYLE.fontSize, maxWidth: "100%", opacity: 0.6 }
        : { padding: `${TEXT_LAYER_PX.padY}px ${showSendButton ? TEXT_LAYER_PX.padRightWithSend : TEXT_LAYER_PX.padLeft}px ${TEXT_LAYER_PX.padY}px ${TEXT_LAYER_PX.padLeft}px`, lineHeight: `${TEXT_LAYER_PX.lineHeight}px`, fontSize: 14, maxWidth: "100%" }}>
      {placeholder}
    </div>
  );

  return (
    <div className={`flex-1 min-w-0 text-composer text-composer--${variant} ${className}`}>
      <LexicalComposer initialConfig={config}>
        <div ref={box} className="relative">
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                className="text-composer__input block w-full rounded-[18px] bg-muted text-foreground outline-none"
                style={{
                  fontSize: 14, lineHeight: `${TEXT_LAYER_PX.lineHeight}px`,
                  padding: `${TEXT_LAYER_PX.padY}px ${showSendButton ? TEXT_LAYER_PX.padRightWithSend : TEXT_LAYER_PX.padLeft}px ${TEXT_LAYER_PX.padY}px ${TEXT_LAYER_PX.padLeft}px`,
                  minHeight: 36, maxHeight: MAX_BOX_PX, overflowY: "auto",
                  whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word",
                  ...(caption ? { ...CAPTION_STYLE, maxHeight: maxHeightPx } : {}),
                  ...(message ? { ...MESSAGE_STYLE, maxHeight: 128 } : {}),
                }}
                aria-label={ariaLabel ?? placeholder}
                aria-placeholder={placeholder}
                placeholder={placeholderEl}
                enterKeyHint={message ? "send" : coarse || caption ? "enter" : "send"}
                data-testid={testId}
                autoCapitalize="sentences"
                spellCheck
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <HistoryPlugin />
          {!message && <TagMenu editorBox={box} inline={listPlacement === "inline"} />}
          {caption && <HashtagMenu editorBox={box} inline={listPlacement === "inline"} />}
          {/* Text past the limit is highlighted IN the text (one layer) — the member sees exactly what to delete. */}
          <CharacterLimitPlugin charset="UTF-16" maxLength={maxLength} renderer={() => <></>} />
          <Bridge value={value} onChange={onChange} onEnter={onEnter} disabled={disabled} autoFocus={autoFocus} handleRef={ref} />
          {showSendButton && value.trim() && (
            <button
              type="button"
              aria-label="Send"
              onPointerDown={(e) => { e.preventDefault(); fire(); }}
              onClick={() => fire()}
              disabled={submitBlocked}
              // 44×44 tap target; the 28px disc is centred on the LAST line (bottom −4px: 22 − 4 = 18 = 8 + 10).
              className="group absolute right-0 bottom-[-4px] z-10 flex h-11 w-11 items-center justify-center disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="flex h-[28px] w-[28px] items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-colors group-hover:bg-primary/85">
                <Send className="h-4 w-4 -translate-x-px" />
              </span>
            </button>
          )}
        </div>
      </LexicalComposer>
      {/* No running counter (Owner, 2026-08-04) — only when over the limit, saying what to do. */}
      {overLimit && (
        <div className="mt-1 pr-2 text-right text-[10px] font-semibold tabular-nums text-destructive">
          {value.length - maxLength} over the {maxLength} limit — shorten to post · {value.length} / {maxLength}
        </div>
      )}
    </div>
  );
});

export default TextComposer;
