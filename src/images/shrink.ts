/** Shrinks an image without cutting anything off (`node-service-kit/images`). */
import { requireLimits } from '../limits.js';
import { toWebp } from './decode.js';

export interface ShrinkOptions {
  /** The largest width of the result. The height follows; the result is never larger than the image. */
  readonly width: number;
  /** An image with more pixels is refused before it is decoded. */
  readonly maxPixels: number;
}

/** The whole image as WebP, transparent where it was; of an animated image its first frame. */
export async function shrinkToWebp(image: Buffer, options: ShrinkOptions): Promise<Buffer> {
  const { width, maxPixels } = options;
  requireLimits({ width, maxPixels });
  return toWebp(image, maxPixels, (source) => source.resize({ width, withoutEnlargement: true }));
}
