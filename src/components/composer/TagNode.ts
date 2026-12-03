/**
 * A tagged member (or @all / @followers) inside the ONE text box — ONE block, like Meta.
 *
 * "token" mode: the browser can never edit inside it. Backspace next to it removes the whole
 * name; the caret can only stand before or after it; typing never lands inside it. That is
 * what makes "I deleted one word and another went" impossible by construction: there is no
 * second, drawn copy of the text — the editor IS the text.
 */
import { TextNode, $applyNodeReplacement, type EditorConfig, type LexicalNode, type NodeKey, type SerializedTextNode, type Spread } from "lexical";

export type SerializedTagNode = Spread<{ tagId: string }, SerializedTextNode>;

export class TagNode extends TextNode {
  __tagId: string;

  static getType(): string {
    return "member-tag";
  }

  static clone(node: TagNode): TagNode {
    return new TagNode(node.__text, node.__tagId, node.__key);
  }

  constructor(name: string, tagId: string, key?: NodeKey) {
    super(name, key);
    this.__tagId = tagId;
  }

  getTagId(): string {
    return this.getLatest().__tagId;
  }

  createDOM(config: EditorConfig): HTMLElement {
    const dom = super.createDOM(config);
    dom.className = "composer-tag";
    dom.setAttribute("data-tag-id", this.__tagId);
    dom.spellcheck = false;
    return dom;
  }

  static importJSON(json: SerializedTagNode): TagNode {
    return $createTagNode(json.text, json.tagId);
  }

  exportJSON(): SerializedTagNode {
    return { ...super.exportJSON(), tagId: this.__tagId, type: "member-tag", version: 1 };
  }

  isTextEntity(): true {
    return true;
  }

  canInsertTextBefore(): boolean {
    return false;
  }

  canInsertTextAfter(): boolean {
    return false;
  }
}

export function $createTagNode(name: string, tagId: string): TagNode {
  return $applyNodeReplacement(new TagNode(name, tagId).setMode("token"));
}

export function $isTagNode(node: LexicalNode | null | undefined): node is TagNode {
  return node instanceof TagNode;
}
