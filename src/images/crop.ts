/** Crops an image to a format, by what is worth seeing in it (`node-service-kit/images`). */
import sharp from 'sharp';
import { requireLimits } from '../limits.js';

export interface CropOptions {
  /** The largest size of the result; its ratio is the format. The result is never larger than the image allows. */
  readonly width: number;
  readonly height: number;
  /** An image with more pixels is refused before it is decoded. */
  readonly maxPixels: number;
}

/** The bytes are no JPEG, PNG, WebP or GIF, are damaged or have too many pixels. */
export class UnusableImage extends Error {
  public override readonly name = 'UnusableImage';
}

/** The first bytes of the formats; nothing else ever reaches the decoder, whatever the source calls it. */
const SIGNATURES = [
  /^\xff\xd8\xff/, // JPEG
  /^\x89PNG\r\n/,
  /^GIF8[79]a/,
  /^RIFF[^]{4}WEBP/,
];
const LONGEST_SIGNATURE = 12;

/** The crop as WebP; of an animated image its first frame. */
export async function cropToWebp(image: Buffer, options: CropOptions): Promise<Buffer> {
  const { width, height, maxPixels } = options;
  requireLimits({ width, height, maxPixels });
  const start = image.toString('latin1', 0, LONGEST_SIGNATURE);
  if (!SIGNATURES.some((signature) => signature.test(start))) {
    throw new UnusableImage('neither JPEG, PNG, WebP nor GIF');
  }
  try {
    const source = sharp(image, { limitInputPixels: maxPixels, autoOrient: true });
    const { autoOrient } = await source.metadata();
    return await source
      .resize({
        ...largestCrop(autoOrient, options),
        fit: 'cover',
        position: sharp.strategy.attention,
      })
      .webp()
      .toBuffer();
  } catch (error) {
    throw new UnusableImage('damaged or too many pixels', { cause: error });
  }
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The size of the largest crop in the format of [target] that the source allows, at most [target] itself. */
function largestCrop(source: Size, target: Size): Size {
  const scale = Math.min(1, source.width / target.width, source.height / target.height);
  return {
    width: Math.max(1, Math.round(target.width * scale)),
    height: Math.max(1, Math.round(target.height * scale)),
  };
}
