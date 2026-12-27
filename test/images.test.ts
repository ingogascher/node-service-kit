import sharp, { type Sharp } from 'sharp';
import { describe, expect, it } from 'vitest';
import { cropToWebp, shrinkToWebp, UnusableImage } from '../src/images/index.js';

const LARGE = { width: 1280, height: 960, maxPixels: 50_000_000 };
const SMALL = { width: 720, height: 540, maxPixels: 50_000_000 };

/** A plain grey image. */
function plain(width: number, height: number): Sharp {
  return sharp({ create: { width, height, channels: 3, background: '#808080' } });
}

/** An animated GIF of two frames, grey and white. */
async function animated(width: number, height: number): Promise<Buffer> {
  const frames = Buffer.concat([
    Buffer.alloc(width * height * 3, 128),
    Buffer.alloc(width * height * 3, 255),
  ]);
  return sharp(frames, { raw: { width, height: height * 2, channels: 3, pageHeight: height } })
    .gif({ delay: [100, 100] })
    .toBuffer();
}

describe('005 TC-001 a crop in 4:3', () => {
  it.each([
    ['1280 × 1707 to 1280 × 960', () => plain(1280, 1707).jpeg().toBuffer(), LARGE, 1280, 960],
    ['1280 × 853 to 1280 × 960', () => plain(1280, 853).jpeg().toBuffer(), LARGE, 1137, 853],
    ['1280 × 853 to 720 × 540', () => plain(1280, 853).jpeg().toBuffer(), SMALL, 720, 540],
    ['200 × 100 to 720 × 540', () => plain(200, 100).png().toBuffer(), SMALL, 133, 100],
    ['an animated GIF 800 × 600 to 720 × 540', () => animated(800, 600), SMALL, 720, 540],
    [
      'a photo of 853 × 1280 stored on its side to 1280 × 960',
      () => plain(1280, 853).jpeg().withMetadata({ orientation: 6 }).toBuffer(),
      LARGE,
      853,
      640,
    ],
  ])('005 TC-001 %s', async (_case, image, options, width, height) => {
    // given
    const bytes = await image();

    // when
    const cropped = await cropToWebp(bytes, options);

    // then
    const result = await sharp(cropped).metadata();
    expect(result).toMatchObject({ format: 'webp', width, height });
    expect(result.pages ?? 1).toBe(1);
  });
});

describe('005 TC-002 what stands out at the edge stays in the image', () => {
  const PATCH = 160;

  /** A plain image with one bright, patterned patch at the given place. */
  async function withPatch(width: number, height: number, left: number, top: number) {
    const stripes = Buffer.alloc(PATCH * PATCH * 3);
    for (let pixel = 0; pixel < PATCH * PATCH; pixel++) {
      const red = (Math.floor(pixel / PATCH / 10) + Math.floor((pixel % PATCH) / 10)) % 2 === 0;
      stripes.set(red ? [230, 40, 20] : [250, 220, 0], pixel * 3);
    }
    const patch = await sharp(stripes, { raw: { width: PATCH, height: PATCH, channels: 3 } })
      .png()
      .toBuffer();
    return plain(width, height)
      .composite([{ input: patch, left, top }])
      .png()
      .toBuffer();
  }

  /** How much of a crop, in pixels of the source, belongs to the patch. */
  async function patchArea(cropped: Buffer): Promise<number> {
    const { data, info } = await sharp(cropped)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let bright = 0;
    for (let at = 0; at < data.length; at += info.channels) {
      const [red = 0, , blue = 0] = data.subarray(at, at + 3);
      bright += red - blue > 80 ? 1 : 0;
    }
    return bright;
  }

  it.each([
    ['portrait, at the top', 600, 1600, 220, 0],
    ['portrait, at the bottom', 600, 1600, 220, 1600 - PATCH],
    ['landscape 3:1, on the right', 1800, 600, 1800 - PATCH, 220],
  ])('005 TC-002 %s', async (_case, width, height, left, top) => {
    // given
    const image = await withPatch(width, height, left, top);

    // when
    const cropped = await cropToWebp(image, { ...LARGE, width: 2000, height: 1500 });

    // then
    expect(await patchArea(cropped)).toBeGreaterThan(PATCH * PATCH * 0.97);
  });
});

describe('005 TC-005 only real images', () => {
  it.each([
    ['JPEG', () => plain(40, 30).jpeg().toBuffer()],
    ['PNG', () => plain(40, 30).png().toBuffer()],
    ['WebP', () => plain(40, 30).webp().toBuffer()],
    ['GIF', () => plain(40, 30).gif().toBuffer()],
  ])('005 TC-005 %s: a WebP comes out', async (_case, image) => {
    // given
    const bytes = await image();

    // when
    const cropped = await cropToWebp(bytes, SMALL);

    // then
    expect((await sharp(cropped).metadata()).format).toBe('webp');
  });

  it.each([
    [
      'SVG',
      () =>
        Promise.resolve(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>'),
        ),
    ],
    ['TIFF', () => plain(40, 30).tiff().toBuffer()],
    ['HTML', () => Promise.resolve(Buffer.from('<!doctype html><p>Not found</p>'))],
    [
      'a JPEG cut off',
      async () => {
        const whole = await sharp({
          create: {
            width: 400,
            height: 300,
            channels: 3,
            background: '#808080',
            noise: { type: 'gaussian', mean: 128, sigma: 40 },
          },
        })
          .jpeg()
          .toBuffer();
        return whole.subarray(0, whole.length / 2);
      },
    ],
    ['an empty file', () => Promise.resolve(Buffer.alloc(0))],
  ])('005 TC-005 %s: refused', async (_case, image) => {
    // given
    const bytes = await image();

    // when
    const cropping = cropToWebp(bytes, SMALL);

    // then
    await expect(cropping).rejects.toBeInstanceOf(UnusableImage);
  });
});

describe('005 TC-006 the limit of the pixels', () => {
  const LIMIT = { width: 40, height: 30, maxPixels: 10_000 };

  it('005 TC-006 exactly 10,000 pixels: accepted', async () => {
    // given
    const image = await plain(100, 100).png().toBuffer();

    // when
    const cropped = await cropToWebp(image, LIMIT);

    // then
    expect((await sharp(cropped).metadata()).width).toBe(40);
  });

  it('005 TC-006 a small file with more pixels: refused', async () => {
    // given
    const image = await plain(101, 100).png().toBuffer();

    // when
    const cropping = cropToWebp(image, LIMIT);

    // then
    await expect(cropping).rejects.toBeInstanceOf(UnusableImage);
  });

  it('005 TC-006 the limit missing: no crop without one', async () => {
    // given
    const image = await plain(10, 10).png().toBuffer();
    const options = { width: 40, height: 30 } as typeof LIMIT;

    // when
    const cropping = cropToWebp(image, options);

    // then
    await expect(cropping).rejects.toThrow('maxPixels');
  });
});

describe('010 TC-023 the whole image, only smaller', () => {
  const OPTIONS = { width: 960, maxPixels: 50_000_000 };

  it.each([
    ['2000 × 1000', () => plain(2000, 1000).jpeg().toBuffer(), 960, 480],
    ['1000 × 2000', () => plain(1000, 2000).jpeg().toBuffer(), 960, 1920],
    ['300 × 200, never enlarged', () => plain(300, 200).jpeg().toBuffer(), 300, 200],
    ['an animated GIF 1200 × 600', () => animated(1200, 600), 960, 480],
    [
      'a photo of 1000 × 2000 stored on its side',
      () => plain(2000, 1000).jpeg().withMetadata({ orientation: 6 }).toBuffer(),
      960,
      1920,
    ],
  ])('010 TC-023 %s', async (_case, image, width, height) => {
    // given
    const bytes = await image();

    // when
    const shrunk = await shrinkToWebp(bytes, OPTIONS);

    // then
    const result = await sharp(shrunk).metadata();
    expect(result).toMatchObject({ format: 'webp', width, height });
    expect(result.pages ?? 1).toBe(1);
  });

  it('010 TC-023 a transparent ground stays transparent', async () => {
    // given
    const image = await sharp({
      create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();

    // when
    const shrunk = await shrinkToWebp(image, OPTIONS);

    // then
    expect((await sharp(shrunk).stats()).isOpaque).toBe(false);
  });

  it.each([
    ['a TIFF', () => plain(40, 30).tiff().toBuffer(), OPTIONS],
    ['too many pixels', () => plain(101, 100).png().toBuffer(), { width: 40, maxPixels: 10_000 }],
  ])('010 TC-023 %s: refused', async (_case, image, options) => {
    // given
    const bytes = await image();

    // when
    const shrinking = shrinkToWebp(bytes, options);

    // then
    await expect(shrinking).rejects.toBeInstanceOf(UnusableImage);
  });
});
