/** How the editor's blocks are drawn while writing, handed to nodes.tsx so the data classes import no screen code. */
import { createContext, type ComponentType } from "react";
import type { BlockDataMap, BlockKind } from "@/components/editor/blocks";
import type { GridImage, ImageData } from "@/components/editor/nodes";

export interface BlockViewSet {
  Image: ComponentType<{ nodeKey: string; data: ImageData }>;
  Grid: ComponentType<{ nodeKey: string; images: GridImage[]; columns: 2 | 3 }>;
  Video: ComponentType<{ nodeKey: string; videoId: string }>;
  Block: ComponentType<{ nodeKey: string; kind: BlockKind; data: BlockDataMap[BlockKind] }>;
  Raw: ComponentType<{ nodeKey: string; html: string }>;
}
export const BlockViews = createContext<BlockViewSet | null>(null);

/** What the page gives the editor. */
export interface EditorServices {
  /** Scan, compress and store one photo; null when it was refused (the uploader has already said why). */
  uploadImage: (file: File) => Promise<string | null>;
}
export const EditorServicesContext = createContext<EditorServices>({ uploadImage: async () => null });
