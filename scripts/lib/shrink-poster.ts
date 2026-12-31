import sharp, { type Sharp } from "sharp";

// The largest a poster shows is a full-width card on a high-density phone.
const MAX_WIDTH = 800;

export async function shrinkPoster(image: ArrayBuffer): Promise<Buffer> {
  const input = Buffer.from(image);
  const save = (picture: Sharp) => picture.resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  if (!(await isLogo(input))) return save(sharp(input).rotate());
  // Thumbnails are cropped to squares, which would cut the ends off a wide logo.
  const { data, info } = await sharp(input).flatten({ background: "#fff" }).png().toBuffer({ resolveWithObject: true });
  const side = Math.round(Math.max(info.width, info.height) * 1.25);
  const [x, y] = [side - info.width, side - info.height];
  const square = await sharp(data).extend({ left: Math.floor(x / 2), right: Math.ceil(x / 2), top: Math.floor(y / 2), bottom: Math.ceil(y / 2), background: "#fff" }).png().toBuffer();
  return save(sharp(square));
}

// Logos are mostly see-through. Posters aren't, even when they have rounded corners.
async function isLogo(input: Buffer): Promise<boolean> {
  const { hasAlpha } = await sharp(input).metadata();
  return !!hasAlpha && (await sharp(input).extractChannel("alpha").stats()).channels[0].mean < 160;
}
