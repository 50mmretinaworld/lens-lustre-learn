/**
 * A photo of an article, in the editor and around it. One place for all of them.
 * Plain <img> on purpose: an article's photo keeps its own size and shape, can be a photo still on the device (blob:), is
 * dragged by the writer, and must look the same as the stored HTML, whose photos are plain <img> too.
 */
import type { ImgHTMLAttributes } from "react";

export default function ArticleImg({ alt, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  return <img alt={alt} decoding="async" {...rest} />;
}
