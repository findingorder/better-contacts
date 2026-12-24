import { saveContactOriginal, saveContactPhoto, photoOrigin, type FoundPhoto, type PhotoCrop } from "./api";

/** A found image ready to save: the part the user chose, or else a person's image cropped and a logo fitted whole. */
export function preparedPhoto(photo: FoundPhoto) {
  if (photo.extend && photo.extended) return toContactPhoto(photo.extended, "cover", photo.crop, undefined, false, true);
  return toContactPhoto(shownImage(photo), photo.source === "logo" ? "contain" : "cover", photo.crop, photo.background, photo.transparent);
}

/** The image to show while editing: the filled stage when the background is extended. */
export function previewImage(photo: FoundPhoto) {
  return photo.extend && photo.extended ? photo.extended : shownImage(photo);
}

/** The image as it will be saved: with its background taken out when it is to be transparent and had none. */
export function shownImage(photo: FoundPhoto) {
  return photo.transparent && photo.cutout ? photo.cutout : photo.image;
}

/** The image set to save with a transparent background, taking out a plain background first if it has no see-through parts. */
export async function withTransparentBackground(photo: FoundPhoto): Promise<FoundPhoto> {
  if (photo.hasTransparency || photo.cutout) return { ...photo, transparent: true, extend: false };
  return { ...photo, transparent: true, extend: false, cutout: await withoutBackground(photo.image) };
}

/**
 * The image set to save with its background extended to the edges of the circle. An image with no crop gets one of
 * the whole image.
 */
export async function withExtendedBackground(photo: FoundPhoto): Promise<FoundPhoto> {
  const extended = photo.extended ?? await extendedStage(photo.image, photo.background);
  // The whole image: a wide or tall one leaves room above and below, or beside it, to fill.
  return { ...photo, crop: photo.crop ?? wholeImageCrop(), extend: true, transparent: false, extended };
}

/** The most pixels on a side of an extended stage: plenty for a 360-pixel avatar cropped from part of it. */
const maxStagePixels = 1600;

/**
 * The image's whole stage, as a JPEG, with the room around the image filled by a blurred, mirrored repetition of the
 * bands along its edges, so it reads as more of its background. Blank bars along an edge (white, black, or see-through, straight across like letterboxing)
 * are filled the same way. Plain margins around a logo are left as they are, since carrying them out just repeats them.
 */
async function extendedStage(image: Blob, background?: string): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = Math.min(1, maxStagePixels / stageSide(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const stage = Math.round(stageSide(width, height));
    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    const sourceContext = source.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) throw new Error("Could not prepare the image.");
    sourceContext.fillStyle = background ?? "#ffffff";
    sourceContext.fillRect(0, 0, width, height);
    sourceContext.drawImage(bitmap, 0, 0, width, height);
    // Bars are found on the image as it is, so see-through ones count as blank.
    const bars = blankBars(bitmap, width, height);
    const content = { x: bars.left, y: bars.top, width: width - bars.left - bars.right, height: height - bars.top - bars.bottom };

    const canvas = document.createElement("canvas");
    canvas.width = stage;
    canvas.height = stage;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the image.");
    const left = Math.round((stage - width) / 2) + content.x;
    const top = Math.round((stage - height) / 2) + content.y;
    // A band along each edge, repeated outward and mirrored so the repeats meet seamlessly, and each corner's block
    // likewise into its corner: more of the background, not more of what is in the middle of the picture.
    const { x, y, width: w, height: h } = content;
    const right = left + w;
    const bottom = top + h;
    const band = Math.max(1, Math.round(Math.min(w, h) * 0.12));
    const copy = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, flipX: boolean, flipY: boolean) => {
      context.save();
      context.translate(dx + (flipX ? sw : 0), dy + (flipY ? sh : 0));
      context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      context.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
      context.restore();
    };
    const out = (from: number, to: number) => Array.from({ length: Math.max(0, Math.ceil(Math.abs(to - from) / band)) }, (_, step) => step);
    for (const step of out(left, 0)) copy(x, y, band, h, left - (step + 1) * band, top, step % 2 === 0, false);
    for (const step of out(right, stage)) copy(x + w - band, y, band, h, right + step * band, top, step % 2 === 0, false);
    for (const step of out(top, 0)) copy(x, y, w, band, left, top - (step + 1) * band, false, step % 2 === 0);
    for (const step of out(bottom, stage)) copy(x, y + h - band, w, band, left, bottom + step * band, false, step % 2 === 0);
    for (const across of out(left, 0)) for (const down of out(top, 0)) {
      copy(x, y, band, band, left - (across + 1) * band, top - (down + 1) * band, across % 2 === 0, down % 2 === 0);
    }
    for (const across of out(right, stage)) for (const down of out(top, 0)) {
      copy(x + w - band, y, band, band, right + across * band, top - (down + 1) * band, across % 2 === 0, down % 2 === 0);
    }
    for (const across of out(left, 0)) for (const down of out(bottom, stage)) {
      copy(x, y + h - band, band, band, left - (across + 1) * band, bottom + down * band, across % 2 === 0, down % 2 === 0);
    }
    for (const across of out(right, stage)) for (const down of out(bottom, stage)) {
      copy(x + w - band, y + h - band, band, band, right + across * band, bottom + down * band, across % 2 === 0, down % 2 === 0);
    }
    // Blurred, the repeats become a soft continuation of the background; the image is then drawn sharp over it.
    const blurred = document.createElement("canvas");
    blurred.width = stage;
    blurred.height = stage;
    const blurContext = blurred.getContext("2d");
    if (!blurContext) throw new Error("Could not prepare the image.");
    blurContext.filter = `blur(${Math.max(3, Math.round(stage * 0.03))}px)`;
    blurContext.drawImage(canvas, 0, 0);
    context.drawImage(blurred, 0, 0);
    context.drawImage(source, x, y, w, h, left, top, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("Could not prepare the image.");
    return blob;
  } finally {
    bitmap.close();
  }
}

/**
 * How many pixels of blank bar run along each edge, at the given size: rows or columns of nothing but white, black,
 * or see-through pixels, ending where the picture runs straight across most of the width (as at letterboxing), not
 * where a logo merely begins. At most a third of each side.
 */
function blankBars(bitmap: ImageBitmap, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return { left: 0, top: 0, right: 0, bottom: 0 };
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const blank = (index: number) => {
    const [r, g, b, a] = [data[index], data[index + 1], data[index + 2], data[index + 3]];
    return a < 24 || (r > 235 && g > 235 && b > 235) || (r < 20 && g < 20 && b < 20);
  };
  // The share of a row or column that is not blank.
  const filled = (count: number, at: (step: number) => number) => {
    let marked = 0;
    for (let step = 0; step < count; step++) if (!blank(at(step))) marked++;
    return marked / count;
  };
  const row = (y: number) => filled(width, (step) => (y * width + step) * 4);
  const column = (x: number) => filled(height, (step) => (step * width + x) * 4);
  const bar = (lines: number, share: (line: number) => number) => {
    let line = 0;
    while (line < lines / 3 && share(line) < 0.02) line++;
    if (line === 0) return 0;
    // The edge of a bar is often a line or two of blended pixels; the picture proper starts just past them.
    for (let edge = line; edge < Math.min(line + 4, lines / 3); edge++) if (share(edge) >= 0.6) return edge;
    return 0;
  };
  return {
    top: bar(height, row),
    bottom: bar(height, (line) => row(height - 1 - line)),
    left: bar(width, column),
    right: bar(width, (line) => column(width - 1 - line)),
  };
}

/**
 * A PNG copy with the plain background around the image taken out: the color along its border, wherever it reaches the
 * edges, and small enclosed patches of it such as the holes in letters. Larger enclosed areas of that color stay, as
 * part of the design. Edges fade out, and lose the background's tint, to stay smooth.
 */
async function withoutBackground(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not take out the background.");
    context.drawImage(bitmap, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    const { data } = pixels;
    const background = borderColor(data, width, height);
    if (!background) throw new Error("The image has no plain background to take out.");
    const distance = (pixel: number) => {
      const at = pixel * 4;
      return Math.abs(data[at] - background[0]) + Math.abs(data[at + 1] - background[1]) + Math.abs(data[at + 2] - background[2]);
    };
    const clear = 54;
    const edge = 150;
    // Fill from the edges through everything close to the background color.
    const reached = new Uint8Array(width * height);
    const queue: number[] = [];
    const visit = (pixel: number) => {
      if (reached[pixel] || distance(pixel) > clear) return;
      reached[pixel] = 1;
      queue.push(pixel);
    };
    for (let column = 0; column < width; column += 1) { visit(column); visit((height - 1) * width + column); }
    for (let row = 0; row < height; row += 1) { visit(row * width); visit(row * width + width - 1); }
    const spread = () => {
      while (queue.length > 0) {
        const pixel = queue.pop()!;
        const column = pixel % width;
        if (column > 0) visit(pixel - 1);
        if (column < width - 1) visit(pixel + 1);
        if (pixel >= width) visit(pixel - width);
        if (pixel < (height - 1) * width) visit(pixel + width);
      }
    };
    spread();
    // Enclosed patches of the background color: cleared when small, like the inside of an "o", and kept when they take up
    // much of the image, like a ring or field that is part of the design.
    const smallPatch = width * height * 0.1;
    for (let start = 0; start < reached.length; start += 1) {
      if (reached[start] || distance(start) > clear) continue;
      const before = queue.length;
      const patch: number[] = [];
      let left = width, right = 0, top = height, bottom = 0;
      visit(start);
      while (queue.length > before) {
        const pixel = queue.pop()!;
        patch.push(pixel);
        const column = pixel % width;
        const row = Math.floor(pixel / width);
        left = Math.min(left, column); right = Math.max(right, column); top = Math.min(top, row); bottom = Math.max(bottom, row);
        if (column > 0) visit(pixel - 1);
        if (column < width - 1) visit(pixel + 1);
        if (pixel >= width) visit(pixel - width);
        if (pixel < (height - 1) * width) visit(pixel + width);
      }
      // Marked 2 while kept, so it is not cleared but not filled again either.
      const wide = right - left + 1 > width * 0.6 || bottom - top + 1 > height * 0.6;
      if (patch.length > smallPatch || wide) for (const pixel of patch) reached[pixel] = 2;
    }
    for (let pixel = 0; pixel < reached.length; pixel += 1) {
      const at = pixel * 4;
      if (reached[pixel] === 1) { data[at + 3] = 0; continue; }
      if (reached[pixel] === 2) continue;
      // A pixel beside the cleared background is an edge: fade it by how close it is to the background color.
      const column = pixel % width;
      const besideCleared = (column > 0 && reached[pixel - 1] === 1) || (column < width - 1 && reached[pixel + 1] === 1)
        || (pixel >= width && reached[pixel - width] === 1) || (pixel < (height - 1) * width && reached[pixel + width] === 1);
      if (!besideCleared) continue;
      const alpha = Math.min(1, Math.max(0.05, (distance(pixel) - clear) / (edge - clear)));
      if (alpha >= 1) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        data[at + channel] = Math.min(255, Math.max(0, Math.round((data[at + channel] - background[channel] * (1 - alpha)) / alpha)));
      }
      data[at + 3] = Math.round(data[at + 3] * alpha);
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not take out the background.");
    return blob;
  } finally {
    bitmap.close();
  }
}

/** Whether the image's visible pixels are mostly very light. */
function isLight(bitmap: ImageBitmap) {
  const side = 48;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(bitmap, 0, 0, side, side);
  const { data } = context.getImageData(0, 0, side, side);
  let weight = 0;
  let light = 0;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255;
    if (alpha < 0.1) continue;
    const luminance = (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
    weight += alpha;
    if (luminance > 0.88) light += alpha;
  }
  return weight > 0 && light / weight > 0.8;
}

const darkBackground = "#1f2328";

/**
 * Room around an image on its stage, as a share of its longer side: lets the crop circle move well past each edge, to
 * center an icon at the very edge or leave room around the whole image.
 */
export const stageMargin = 0.25;

/** The margin images were staged with before it grew, which crops kept with their originals without a margin used. */
export const earlierStageMargin = 0.08;

/** A crop made on a stage with another margin, as the same part of the image on this stage. */
export function cropOnThisStage(crop: PhotoCrop, margin: number): PhotoCrop {
  const scale = (1 + 2 * margin) / (1 + 2 * stageMargin);
  const size = Math.min(1, crop.size * scale);
  const clamp = (value: number) => Math.min(1 - size, Math.max(0, value));
  return { x: clamp((crop.x - 0.5) * scale + 0.5), y: clamp((crop.y - 0.5) * scale + 0.5), size };
}

/** The side of an image's stage: its longer side, with the margin all around. */
function stageSide(width: number, height: number) {
  return Math.max(width, height) * (1 + 2 * stageMargin);
}

/** The size images are saved at: Outlook shows contact images small, and phones crop them to a circle. */
const photoSize = 360;

/**
 * A square JPEG, the shape and format Outlook keeps contact images in: the given crop, or else the middle of an image, or
 * a whole logo fitted inside with a margin so a wide one is not cut off. A PNG instead when it is to stay transparent.
 */
export async function toContactPhoto(image: Blob, fit: "cover" | "contain" = "cover", crop?: PhotoCrop, background?: string,
  transparent = false, staged = false): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    // A staged image is already the whole stage, room included.
    const stage = staged ? bitmap.width : stageSide(bitmap.width, bitmap.height);
    const size = fit === "contain" ? photoSize : Math.min(photoSize, crop ? Math.round(crop.size * stage) : side);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the image.");
    // JPEG has no transparency; a white background keeps transparent avatars from turning black. A logo drawn in white
    // (some are, for dark pages) would vanish on it, so a light logo gets a dark background instead.
    if (!transparent) {
      context.fillStyle = background ?? (fit === "contain" && isLight(bitmap) ? darkBackground : "#ffffff");
      context.fillRect(0, 0, size, size);
    }
    if (crop) {
      // The image sits in the middle of its stage; the crop is a square of that stage.
      const scale = size / (crop.size * stage);
      const left = ((stage - bitmap.width) / 2 - crop.x * stage) * scale;
      const top = ((stage - bitmap.height) / 2 - crop.y * stage) * scale;
      context.drawImage(bitmap, left, top, bitmap.width * scale, bitmap.height * scale);
    } else if (fit === "contain") {
      const room = size * 0.76;
      const scale = room / Math.max(bitmap.width, bitmap.height);
      const width = bitmap.width * scale;
      const height = bitmap.height * scale;
      context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
    } else {
      context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, transparent ? "image/png" : "image/jpeg", 0.9));
    if (!blob) throw new Error("Could not prepare the image.");
    return blob;
  } finally {
    bitmap.close();
  }
}

/**
 * The plain color around an image: the most common color along its border, if at least a third of the border has it.
 * The corners alone can mislead, when part of a logo reaches them.
 */
function borderColor(data: Uint8ClampedArray, width: number, height: number): number[] | undefined {
  const border: number[] = [];
  for (let column = 0; column < width; column += 1) border.push(column, (height - 1) * width + column);
  for (let row = 1; row < height - 1; row += 1) border.push(row * width, row * width + width - 1);
  const buckets = new Map<number, number[]>();
  for (const pixel of border) {
    const at = pixel * 4;
    const key = ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(at);
    else buckets.set(key, [at]);
  }
  let common: number[] = [];
  for (const bucket of buckets.values()) if (bucket.length > common.length) common = bucket;
  if (common.length < border.length / 3) return undefined;
  return [0, 1, 2].map((channel) => common.reduce((sum, at) => sum + data[at + channel], 0) / common.length);
}

/** Whether any of the image is see-through. */
function hasTransparentPixels(bitmap: ImageBitmap) {
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
  return false;
}

interface Box { left: number; top: number; width: number; height: number }

/** Which pixels of a small copy of the image are drawn, as against transparent or the plain background color. */
function drawnPixels(bitmap: ImageBitmap) {
  const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const corners = [0, width - 1, (height - 1) * width, height * width - 1].map((pixel) => pixel * 4);
  const transparent = corners.reduce((sum, at) => sum + data[at + 3], 0) / corners.length < 128;
  const background = transparent ? undefined : borderColor(data, width, height);
  const drawn = new Uint8Array(width * height);
  for (let pixel = 0; pixel < drawn.length; pixel += 1) {
    const at = pixel * 4;
    if (data[at + 3] < 40) continue;
    if (background && Math.abs(data[at] - background[0]) + Math.abs(data[at + 1] - background[1]) + Math.abs(data[at + 2] - background[2]) < 60) continue;
    drawn[pixel] = 1;
  }
  return { drawn, width, height, scale, data };
}

type DrawnPixels = { drawn: Uint8Array; width: number; height: number; data: Uint8ClampedArray };

/** The separate shapes among the marked pixels (touching corners count), each as its pixels and box. */
function shapesOf(marked: Uint8Array, width: number) {
  const seen = new Uint8Array(marked.length);
  const shapes: Array<{ pixels: number[]; box: Box }> = [];
  for (let start = 0; start < marked.length; start += 1) {
    if (!marked[start] || seen[start]) continue;
    const pixels: number[] = [];
    let left = Infinity, top = Infinity, right = -1, bottom = -1;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const pixel = stack.pop()!;
      pixels.push(pixel);
      const column = pixel % width;
      const row = Math.floor(pixel / width);
      left = Math.min(left, column); right = Math.max(right, column); top = Math.min(top, row); bottom = Math.max(bottom, row);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((!dx && !dy) || column + dx < 0 || column + dx >= width) continue;
          const next = pixel + dy * width + dx;
          if (next < 0 || next >= marked.length || seen[next] || !marked[next]) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    shapes.push({ pixels, box: { left, top, width: right - left + 1, height: bottom - top + 1 } });
  }
  return shapes;
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

function union(a: Box, b: Box): Box {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return { left, top, width: Math.max(a.left + a.width, b.left + b.width) - left, height: Math.max(a.top + a.height, b.top + b.height) - top };
}

/**
 * A logo's icon told apart by color: in a name set in one color, a compact patch of other colors, such as the heart
 * beside Southwest's name, which sits too close to the letters to be split off by a gap. Shapes of the main color that
 * lie mostly within the patch, like part of a multicolored icon, are taken in with it.
 */
function colorIconBox(pixels: DrawnPixels, all: Box): Box | undefined {
  const { drawn, width, data } = pixels;
  const buckets = new Map<number, number>();
  let solid = 0;
  for (let pixel = 0; pixel < drawn.length; pixel += 1) {
    const at = pixel * 4;
    if (!drawn[pixel] || data[at + 3] < 200) continue;
    solid += 1;
    const key = ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  let mainKey = -1, mainCount = 0;
  for (const [key, count] of buckets) if (count > mainCount) { mainKey = key; mainCount = count; }
  if (solid === 0 || mainCount < solid * 0.35) return undefined;
  const main = [(mainKey >> 8) & 15, (mainKey >> 4) & 15, mainKey & 15].map((level) => level * 16 + 8);
  const accent = new Uint8Array(drawn.length);
  let accents = 0;
  for (let pixel = 0; pixel < drawn.length; pixel += 1) {
    const at = pixel * 4;
    if (!drawn[pixel] || data[at + 3] < 200) continue;
    if (Math.abs(data[at] - main[0]) + Math.abs(data[at + 1] - main[1]) + Math.abs(data[at + 2] - main[2]) < 150) continue;
    accent[pixel] = 1;
    accents += 1;
  }
  if (accents < solid * 0.01 || accents > solid * 0.5) return undefined;
  // The largest patch of other colors, with patches close beside it (the lobes of a heart) taken in.
  const patches = shapesOf(accent, width).sort((a, b) => b.pixels.length - a.pixels.length);
  let box = patches[0].box;
  const near = (a: Box, b: Box, room: number) => overlaps({ left: a.left - room, top: a.top - room, width: a.width + 2 * room, height: a.height + 2 * room }, b);
  for (const patch of patches.slice(1)) {
    if (patch.pixels.length < 4 || !near(box, patch.box, Math.max(2, Math.round(Math.max(box.width, box.height) * 0.15)))) continue;
    box = union(box, patch.box);
  }
  // Shapes of the main color mostly inside it, grown by a little, belong to the icon too.
  const room = Math.round(Math.max(box.width, box.height) * 0.25);
  const grown = { left: box.left - room, top: box.top - room, width: box.width + 2 * room, height: box.height + 2 * room };
  for (const shape of shapesOf(drawn, width)) {
    if (!overlaps(shape.box, grown) || shape.box.width > grown.width || shape.box.height > grown.height) continue;
    const inside = shape.pixels.filter((pixel) => {
      const column = pixel % width;
      const row = Math.floor(pixel / width);
      return column >= grown.left && column < grown.left + grown.width && row >= grown.top && row < grown.top + grown.height;
    }).length;
    if (inside >= shape.pixels.length * 0.8) box = union(box, shape.box);
  }
  const aspect = box.width / box.height;
  if (aspect < 0.6 || aspect > 1.6) return undefined;
  if (box.width * box.height > all.width * all.height * 0.5) return undefined;
  return box;
}

/** The box around the drawn pixels within a range of columns and rows, if any. */
function drawnBox(pixels: { drawn: Uint8Array; width: number }, columns: [number, number], rows: [number, number]): Box | undefined {
  let left = Infinity, top = Infinity, right = -1, bottom = -1;
  for (let row = rows[0]; row < rows[1]; row += 1) {
    for (let column = columns[0]; column < columns[1]; column += 1) {
      if (!pixels.drawn[row * pixels.width + column]) continue;
      left = Math.min(left, column); right = Math.max(right, column);
      top = Math.min(top, row); bottom = Math.max(bottom, row);
    }
  }
  return right < 0 ? undefined : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** The stretches of columns (or rows) that have something drawn, split where at least `gap` empty ones lie between. */
function stretches(counts: number[], gap: number): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  let start = -1, empty = 0;
  counts.forEach((count, index) => {
    if (count > 0) {
      if (start < 0) start = index;
      else if (empty >= gap) { found.push([start, index - empty]); start = index; }
      empty = 0;
    } else if (start >= 0) empty += 1;
  });
  if (start >= 0) found.push([start, counts.length - empty]);
  return found;
}

/**
 * A logo's icon, when it has one beside, above, or below its name: the first or last shape, roughly square, set apart
 * from the rest by a wider gap than any within it, with the rest wide like a line of text.
 */
function iconBox(pixels: { drawn: Uint8Array; width: number; height: number }, all: Box): Box | undefined {
  for (const across of [true, false]) {
    const length = across ? pixels.width : pixels.height;
    const counts = new Array<number>(length).fill(0);
    for (let row = 0; row < pixels.height; row += 1) {
      for (let column = 0; column < pixels.width; column += 1) {
        if (pixels.drawn[row * pixels.width + column]) counts[across ? column : row] += 1;
      }
    }
    const parts = stretches(counts, Math.max(2, Math.round((across ? all.width : all.height) * 0.025)));
    if (parts.length < 2) continue;
    const gaps = parts.slice(1).map((part, index) => part[0] - parts[index][1]);
    const whole: [number, number] = [0, across ? pixels.height : pixels.width];
    const boxOf = (range: [number, number]) => across ? drawnBox(pixels, range, whole) : drawnBox(pixels, whole, range);
    const last = parts.length - 1;
    // The icon first (before the name, or above it), or else last.
    const candidates = [
      { icon: parts[0], gap: gaps[0], others: gaps.slice(1), rest: [parts[1][0], parts[last][1]] as [number, number] },
      { icon: parts[last], gap: gaps[gaps.length - 1], others: gaps.slice(0, -1), rest: [parts[0][0], parts[last - 1][1]] as [number, number] },
    ];
    for (const candidate of candidates) {
      if (candidate.others.length > 0 && candidate.gap < 1.5 * Math.max(...candidate.others)) continue;
      const icon = boxOf(candidate.icon);
      const rest = boxOf(candidate.rest);
      if (!icon || !rest) continue;
      const aspect = icon.width / icon.height;
      if (aspect < 0.6 || aspect > 1.6) continue;
      if (across && (icon.height < all.height * 0.6 || rest.width < icon.width * 1.2 || rest.width < rest.height * 1.5)) continue;
      if (!across && (rest.width < rest.height * 2.5 || icon.height < rest.height)) continue;
      return icon;
    }
  }
  return undefined;
}

/**
 * Where to start cropping an image that is not square, or nothing for a square one: a logo's icon without its name
 * when it has one, a whole logo otherwise, and the middle of any other image. Also the background that shows through.
 */
export async function suggestedCrop(image: Blob, logo: boolean): Promise<{ crop?: PhotoCrop; background?: string; hasTransparency?: boolean }> {
  const bitmap = await createImageBitmap(image);
  try {
    const result = cropFor(bitmap, logo);
    return { ...result, hasTransparency: hasTransparentPixels(bitmap) };
  } finally {
    bitmap.close();
  }
}

function cropFor(bitmap: ImageBitmap, logo: boolean): { crop?: PhotoCrop; background?: string } {
  const background = logo && isLight(bitmap) ? darkBackground : "#ffffff";
  const { width, height } = bitmap;
  if (Math.abs(width - height) <= Math.max(width, height) * 0.02) return { background };
  const stage = stageSide(width, height);
  if (!logo) {
    const side = Math.min(width, height) / stage;
    return { crop: { x: (1 - side) / 2, y: (1 - side) / 2, size: side }, background };
  }
  const pixels = drawnPixels(bitmap);
  const all = pixels && drawnBox(pixels, [0, pixels.width], [0, pixels.height]);
  if (!pixels || !all) {
    const side = Math.max(width, height) / stage;
    return { crop: { x: (1 - side) / 2, y: (1 - side) / 2, size: side }, background };
  }
  const icon = iconBox(pixels, all) ?? colorIconBox(pixels, all);
  const box = icon ?? all;
  // Room around it, so the round avatar does not clip its edges.
  const side = Math.min(stage, (Math.max(box.width, box.height) / pixels.scale) * (icon ? 1.4 : 1.12));
  const centerX = (stage - width) / 2 + (box.left + box.width / 2) / pixels.scale;
  const centerY = (stage - height) / 2 + (box.top + box.height / 2) / pixels.scale;
  const size = side / stage;
  const clamp = (value: number) => Math.min(1 - size, Math.max(0, value));
  return { crop: { x: clamp(centerX / stage - size / 2), y: clamp(centerY / stage - size / 2), size }, background };
}

/** The image with where to start cropping it, if it is not square. */
export async function withSuggestedCrop(photo: FoundPhoto): Promise<FoundPhoto> {
  try {
    return { ...photo, ...await suggestedCrop(photo.image, photo.source === "logo") };
  } catch {
    return photo;
  }
}

/**
 * The smallest square whose round avatar holds everything drawn within the current crop (or the whole image), ignoring
 * the background and shapes the crop cuts through: centered on what is drawn, and as wide as its farthest pixel is from
 * that center, plus a hairline.
 */
export async function fittedCrop(image: Blob, crop?: PhotoCrop, padding = true): Promise<PhotoCrop | undefined> {
  const bitmap = await createImageBitmap(image);
  try {
    const pixels = drawnPixels(bitmap);
    if (!pixels) return undefined;
    const stage = stageSide(bitmap.width, bitmap.height);
    const area = crop ?? { x: 0, y: 0, size: 1 };
    // Each pixel's center on the stage, as a fraction of it.
    const stageX = (column: number) => ((stage - bitmap.width) / 2 + (column + 0.5) / pixels.scale) / stage;
    const stageY = (row: number) => ((stage - bitmap.height) / 2 + (row + 0.5) / pixels.scale) / stage;
    const within = (pixel: number) => {
      const x = stageX(pixel % pixels.width);
      const y = stageY(Math.floor(pixel / pixels.width));
      return x >= area.x && x <= area.x + area.size && y >= area.y && y <= area.y + area.size;
    };
    // Each separate shape, kept whole if it lies wholly within the crop; a shape the crop cuts through, such as the edge
    // of a letter beside an icon, is left out, unless nothing lies wholly within.
    const whole: number[] = [];
    const cut: number[] = [];
    const seen = new Uint8Array(pixels.drawn.length);
    for (let start = 0; start < pixels.drawn.length; start += 1) {
      if (!pixels.drawn[start] || seen[start]) continue;
      const shape: number[] = [];
      let crossesEdge = false;
      const stack = [start];
      seen[start] = 1;
      while (stack.length > 0) {
        const pixel = stack.pop()!;
        if (within(pixel)) shape.push(pixel);
        else crossesEdge = true;
        const column = pixel % pixels.width;
        for (const next of [column > 0 ? pixel - 1 : -1, column < pixels.width - 1 ? pixel + 1 : -1, pixel - pixels.width, pixel + pixels.width]) {
          if (next < 0 || next >= pixels.drawn.length || seen[next] || !pixels.drawn[next]) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
      (crossesEdge ? cut : whole).push(...shape);
    }
    const chosen = whole.length > 0 ? whole : cut;
    if (chosen.length === 0) return undefined;
    const inside = chosen.map((pixel): [number, number] => [stageX(pixel % pixels.width), stageY(Math.floor(pixel / pixels.width))]);
    const xs = inside.map(([x]) => x);
    const ys = inside.map(([, y]) => y);
    const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const half = 0.5 / (pixels.scale * stage);
    const radius = Math.max(...inside.map(([x, y]) => Math.hypot(x - centerX, y - centerY))) + half;
    // With padding, a slight margin between the drawing and the circle; without, the circle touches it.
    const size = Math.min(1, Math.max(0.02, radius * 2 * (padding ? 1.03 : 1)));
    const clamp = (value: number) => Math.min(1 - size, Math.max(0, value));
    return { x: clamp(centerX - size / 2), y: clamp(centerY - size / 2), size };
  } finally {
    bitmap.close();
  }
}

/** The mark this app looks for to know the image is its placeholder; the server checks for the same text. */
const placeholderMark = "BetterContacts placeholder";

/**
 * The contact's initial as an image, drawn like its avatar, saved in place of a removed image since Outlook does not
 * let apps remove one. A PNG text chunk marks it, so this app shows its own avatar rather than this picture.
 */
export async function initialPhoto(initial: string, background: string, foreground: string): Promise<Blob> {
  const fontSize = Math.round(photoSize * 15 / 34);
  const font = `500 ${fontSize}px "DM Mono", monospace`;
  await document.fonts.load(font, initial).catch(() => undefined);
  const canvas = document.createElement("canvas");
  canvas.width = photoSize;
  canvas.height = photoSize;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the image.");
  context.fillStyle = background;
  context.fillRect(0, 0, photoSize, photoSize);
  context.fillStyle = foreground;
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(initial, photoSize / 2, photoSize / 2);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("Could not prepare the image.");
  return withTextChunk(new Uint8Array(await png.arrayBuffer()), "Comment", placeholderMark);
}

/** A PNG with a text chunk added just after its header, where readers look first. */
function withTextChunk(png: Uint8Array, keyword: string, text: string): Blob {
  const payload = new TextEncoder().encode(`tEXt${keyword}\0${text}`);
  const chunk = new Uint8Array(payload.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length - 4);
  chunk.set(payload, 4);
  view.setUint32(payload.length + 4, crc32(payload));
  // The 8-byte signature, then the header chunk: 4 bytes length, 4 type, 13 data, 4 checksum.
  const headerEnd = 8 + 25;
  return new Blob([png.slice(0, headerEnd), chunk, png.slice(headerEnd)], { type: "image/png" });
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** The longest side an original is kept at: plenty to crop from again, and small enough to upload quickly. */
const maxOriginalPixels = 2048;

/** The original to keep: as it is, or a smaller copy when it is very large, PNG where it has see-through parts. */
async function keptOriginal(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const known = ["image/jpeg", "image/png", "image/webp"].includes(image.type);
    if (longest <= maxOriginalPixels && image.size <= 8_000_000 && known) return image;
    const scale = Math.min(1, maxOriginalPixels / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return image;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = hasTransparentPixels(bitmap) ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    return blob ?? image;
  } finally {
    bitmap.close();
  }
}

/**
 * Saves the image to the contact, cut as chosen, then keeps its original in OneDrive with how it was cut, for Adjust
 * Cropping. The original is a convenience: when it cannot be kept, the image is still saved.
 */
export async function saveContactImage(contactId: string, photo: FoundPhoto): Promise<void> {
  await saveContactPhoto(contactId, await preparedPhoto(photo), photoOrigin(photo));
  try {
    await saveContactOriginal(contactId, await keptOriginal(photo.image), {
      crop: photo.crop, margin: stageMargin, transparent: photo.transparent === true, extend: photo.extend === true, background: photo.background,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "UNAUTHENTICATED") throw error;
    console.warn("The original image could not be kept in OneDrive:", error);
  }
}

/** A crop of the whole image, within the margin the cropper adds around it. */
export function wholeImageCrop() {
  const margin = stageMargin / (1 + 2 * stageMargin);
  return { x: margin, y: margin, size: 1 - 2 * margin };
}
