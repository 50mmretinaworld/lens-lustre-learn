/**
 * page-flip 2.0.7 (StPageFlip) ships no type declarations. Only the part the Magazine reader uses
 * (src/components/magazine/FlipBook.tsx) is declared; see node_modules/page-flip/src for the source.
 */
declare module "page-flip/dist/js/page-flip.module.js" {
  export interface FlipSettings {
    width: number;
    height: number;
    size?: "fixed" | "stretch";
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
    drawShadow?: boolean;
    flippingTime?: number;
    usePortrait?: boolean;
    startZIndex?: number;
    autoSize?: boolean;
    maxShadowOpacity?: number;
    showCover?: boolean;
    mobileScrollSupport?: boolean;
    swipeDistance?: number;
    clickEventForward?: boolean;
    useMouseEvents?: boolean;
    showPageCorners?: boolean;
    disableFlipByClick?: boolean;
    startPage?: number;
  }
  export interface PagePoint { x: number; y: number }
  export interface PageRect { left: number; top: number; width: number; height: number; pageWidth: number }
  export type FlipCornerName = "top" | "bottom";
  export class PageFlip {
    constructor(element: HTMLElement, settings: FlipSettings);
    loadFromHTML(items: HTMLElement[]): void;
    updateFromHtml(items: HTMLElement[]): void;
    destroy(): void;
    update(): void;
    flipNext(corner?: FlipCornerName): void;
    flipPrev(corner?: FlipCornerName): void;
    flip(page: number, corner?: FlipCornerName): void;
    turnToPage(page: number): void;
    getCurrentPageIndex(): number;
    getPageCount(): number;
    getOrientation(): "portrait" | "landscape";
    getState(): "user_fold" | "fold_corner" | "flipping" | "read";
    getBoundsRect(): PageRect;
    startUserTouch(pos: PagePoint): void;
    userMove(pos: PagePoint, isTouch: boolean): void;
    userStop(pos: PagePoint, isSwipe?: boolean): void;
    on(event: "flip", cb: (e: { data: number }) => void): PageFlip;
    on(event: "changeOrientation", cb: (e: { data: string }) => void): PageFlip;
    on(event: "changeState", cb: (e: { data: string }) => void): PageFlip;
    on(event: "init" | "update", cb: (e: { data: unknown }) => void): PageFlip;
  }
}
