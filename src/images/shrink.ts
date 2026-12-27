/** Shrinks an image without cutting anything off (`node-service-kit/images`). */

export interface ShrinkOptions {
  /** The largest width of the result. The height follows; the result is never larger than the image. */
  readonly width: number;
  /** An image with more pixels is refused before it is decoded. */
  readonly maxPixels: number;
}

/** The whole image as WebP, transparent where it was; of an animated image its first frame. */
export function shrinkToWebp(_image: Buffer, _options: ShrinkOptions): Promise<Buffer> {
  return Promise.reject(new Error('not implemented'));
}
