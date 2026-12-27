/** What every image passes before anything is made of it. */
import sharp, { type Sharp } from 'sharp';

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

/** What [change] makes of the image as WebP; upright, and of an animated image only the first frame. */
export async function toWebp(
  image: Buffer,
  maxPixels: number,
  change: (source: Sharp) => Sharp | Promise<Sharp>,
): Promise<Buffer> {
  const start = image.toString('latin1', 0, LONGEST_SIGNATURE);
  if (!SIGNATURES.some((signature) => signature.test(start))) {
    throw new UnusableImage('neither JPEG, PNG, WebP nor GIF');
  }
  try {
    const source = sharp(image, { limitInputPixels: maxPixels, autoOrient: true });
    const changed = await change(source);
    return await changed.webp().toBuffer();
  } catch (error) {
    throw new UnusableImage('damaged or too many pixels', { cause: error });
  }
}
