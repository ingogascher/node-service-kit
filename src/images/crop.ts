/** Crops an image to a format, by what is worth seeing in it (`node-service-kit/images`). */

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

/** The crop as WebP; of an animated image its first frame. */
export function cropToWebp(_image: Buffer, _options: CropOptions): Promise<Buffer> {
  void [_image, _options];
  return Promise.reject(new Error('not implemented'));
}
