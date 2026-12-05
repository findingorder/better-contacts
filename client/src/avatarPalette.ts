export type AvatarColor = { background: string; foreground: string };

const paletteSize = 16;
const hexColor = /^#[\da-f]{6}$/i;
const schemes = [["analogic", 8], ["complement", 6]] as const;
const requestsBySeed = new Map<string, Promise<AvatarColor[] | undefined>>();

function rgb(hex: string) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
}

function hsl(hex: string) {
  const [red, green, blue] = rgb(hex).map((channel) => channel / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const chroma = max - min;
  const lightness = (max + min) / 2;
  if (chroma === 0) return { hue: 210, saturation: 0, lightness };

  let hue: number;
  if (max === red) hue = (green - blue) / chroma;
  else if (max === green) hue = (blue - red) / chroma + 2;
  else hue = (red - green) / chroma + 4;
  return { hue: (hue * 60 + 360) % 360, saturation: chroma / (1 - Math.abs(2 * lightness - 1)), lightness };
}

function hexFromHsl(hue: number, saturation: number, lightness: number) {
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const channels = [0, 8, 4].map((offset) => {
    const position = (offset + hue / 30) % 12;
    const channel = lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
    return Math.round(channel * 255).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function avatarColor(background: string): AvatarColor {
  const [red, green, blue] = rgb(background).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return { background, foreground: blackContrast >= whiteContrast ? "#000000" : "#ffffff" };
}

export function createAvatarPalette(seed: string): AvatarColor[] {
  const { hue, saturation, lightness } = hsl(seed);
  const baseSaturation = Math.max(0.26, Math.min(saturation, 0.74));
  const baseLightness = Math.max(0.53, Math.min(lightness, 0.68));
  const hueOffsets = [-42, -32, -22, -10, 2, 14, 26, 38, 138, 151, 162, 175, 187, 199, 211, 222];
  const lightnessOffsets = [-0.14, 0.11, -0.04, 0.17, -0.13, 0.03, 0.15, -0.09, 0.10, -0.15, 0.03, 0.18, -0.09, 0.12, -0.03, 0.04];
  return hueOffsets.map((offset, index) => avatarColor(hexFromHsl(
    (hue + offset + 360) % 360, baseSaturation, baseLightness + lightnessOffsets[index],
  )));
}

function colorDistance(left: number[], right: number[]) {
  return left.reduce((distance, channel, index) => distance + (channel - right[index]) ** 2, 0);
}

function spreadPalette(colors: string[]): AvatarColor[] {
  const candidates = [...new Set(colors)].map((color) => ({ color, channels: rgb(color) }));
  const chosen = candidates.splice(0, 2);
  while (chosen.length < paletteSize && candidates.length) {
    let bestIndex = 0;
    let bestDistance = -1;
    candidates.forEach((candidate, index) => {
      const distance = Math.min(...chosen.map(({ channels }) => colorDistance(candidate.channels, channels)));
      if (distance > bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });
    chosen.push(...candidates.splice(bestIndex, 1));
  }
  return chosen.map(({ color }) => avatarColor(color));
}

async function fetchScheme(seed: string, mode: string, count: number) {
  const query = new URLSearchParams({ hex: seed.slice(1), mode, count: String(count) });
  const response = await fetch(`https://www.thecolorapi.com/scheme?${query}`, {
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error("Unable to load avatar colors.");
  const result: { colors?: { hex?: { value?: string } }[] } = await response.json();
  return (result.colors ?? [])
    .map((color) => color.hex?.value?.toLowerCase())
    .filter((color): color is string => typeof color === "string" && hexColor.test(color));
}

export function requestAvatarPalette(seed: string): Promise<AvatarColor[] | undefined> {
  const cached = requestsBySeed.get(seed);
  if (cached) return cached;

  const request = Promise.all(schemes.map(([mode, count]) => fetchScheme(seed, mode, count)))
    .then(([analogous, complementary]) => {
      if (!analogous.length || !complementary.length) throw new Error("Incomplete avatar palette.");
      const fallback = createAvatarPalette(seed).map(({ background }) => background);
      return spreadPalette([analogous[0], complementary[0], ...analogous, ...complementary, ...fallback]);
    })
    .catch(() => {
      requestsBySeed.delete(seed);
      return undefined;
    });
  requestsBySeed.set(seed, request);
  return request;
}

function avatarIndex(id: string, size: number) {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  }
  return ((hash ^ (hash >>> 16)) >>> 0) % size;
}

export function assignAvatarColors(ids: readonly string[], palette: readonly AvatarColor[]): AvatarColor[] {
  const channels = palette.map(({ background }) => rgb(background));
  const recent: number[] = [];
  const recentLimit = Math.min(9, palette.length - 1);

  return ids.map((id) => {
    const preferred = avatarIndex(id, palette.length);
    const previous = recent.at(-1);
    let chosen = preferred;
    let bestDistance = -1;

    for (let offset = 0; offset < palette.length; offset++) {
      const index = (preferred + offset) % palette.length;
      if (recent.includes(index)) continue;
      const distance = previous == null ? Infinity : colorDistance(channels[index], channels[previous]);
      if (distance > bestDistance) {
        chosen = index;
        bestDistance = distance;
      }
      if (distance >= 65 ** 2) break;
    }

    recent.push(chosen);
    if (recent.length > recentLimit) recent.shift();
    return palette[chosen];
  });
}
