import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { shrinkPoster } from "./shrink-poster.ts";

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#b4441a" } }).png().toBuffer();
const arrayBuffer = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

test("a large poster shrinks to 800 wide, keeps its shape and becomes WebP", async () => {
  const meta = await sharp(await shrinkPoster(arrayBuffer(await png(2000, 1000)))).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 800, 400]);
});

test("a small poster isn't enlarged", async () => {
  const meta = await sharp(await shrinkPoster(arrayBuffer(await png(400, 400)))).metadata();
  assert.deepEqual([meta.width, meta.height], [400, 400]);
});

test("something that isn't an image fails instead of saving junk", async () => {
  await assert.rejects(shrinkPoster(new TextEncoder().encode("<html>").buffer as ArrayBuffer));
});

test("a see-through logo is centred on a white square, so thumbnails don't crop it", async () => {
  const mark = await sharp({ create: { width: 200, height: 100, channels: 4, background: "#105577" } }).png().toBuffer();
  const logo = await sharp({ create: { width: 1000, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: mark }]).png().toBuffer();
  const small = await shrinkPoster(arrayBuffer(logo));
  const { width, height } = await sharp(small).metadata();
  assert.deepEqual([width, height], [800, 800]);
  const { data } = await sharp(small).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.ok(data.every((value) => value > 250));
});

test("a poster with an unused see-through layer keeps its shape", async () => {
  const poster = await sharp({ create: { width: 400, height: 600, channels: 4, background: "#b4441a" } }).png().toBuffer();
  const meta = await sharp(await shrinkPoster(arrayBuffer(poster))).metadata();
  assert.deepEqual([meta.width, meta.height], [400, 600]);
});
