/**
 * Removes lettering from a picture: finds the strokes, then rebuilds only those
 * pixels from the artwork around them. Everything between the letters is left as it was.
 */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Raster {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

/** Contrast with the surroundings that starts a stroke, and that continues one. */
const STRONG = 55;
const WEAK = 28;
/** Character size at which strokes are still easy to tell apart. */
const STROKE_GLYPH = 20;
/** Detail around the lettering, as a standard deviation, that is worth imitating. */
const TEXTURE = 5;
const PATCH_RADIUS = 3;

/**
 * Returns a picture of the same size holding only the rebuilt pixels, the rest transparent.
 *
 * `region` is where the lettering is, `glyph` the size of one character, and
 * `avoid` lists other lettering that must not be mistaken for artwork.
 */
export function eraseLettering(source: Raster, region: Area, glyph: number, avoid: Area[] = []): Raster {
  const { width, height } = source;
  const mask = findLettering(source, region, glyph);
  const unknown = mask.slice();
  for (const area of avoid) {
    forEachPixel(area, width, height, (at) => {
      unknown[at] = 1;
    });
  }

  const base = blur(fillSmoothly(source, unknown), width, height, 4);
  const rebuilt = addTexture(source, base, mask, unknown, region);
  // Soft edges hide the small colour shifts of compressed pictures.
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      if (!mask[at]) continue;
      let covered = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = clamp(x + dx, width);
          const ny = clamp(y + dy, height);
          covered += mask[ny * width + nx];
        }
      }
      for (let c = 0; c < 3; c++) data[at * 4 + c] = rebuilt[at * 3 + c];
      data[at * 4 + 3] = covered === 9 ? 255 : 150;
    }
  }
  return { data, width, height };
}

/** Strokes are found on a reduced copy, which takes a fraction of the time. */
function findLettering(source: Raster, region: Area, glyph: number): Uint8Array {
  const step = Math.max(1, Math.floor(glyph / STROKE_GLYPH));
  if (step === 1) return findStrokes(source, region, glyph);
  const { width, height } = source;
  const small = shrink(source, step);
  const scaled = { x: region.x / step, y: region.y / step, width: region.width / step, height: region.height / step };
  const strokes = findStrokes(small, scaled, glyph / step);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / step) * small.width;
    for (let x = 0; x < width; x++) mask[y * width + x] = strokes[row + Math.floor(x / step)];
  }
  return mask;
}

function shrink({ data, width, height }: Raster, step: number): Raster {
  const w = Math.ceil(width / step);
  const h = Math.ceil(height / step);
  const small = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const bottom = Math.min(height, (y + 1) * step);
    for (let x = 0; x < w; x++) {
      const right = Math.min(width, (x + 1) * step);
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let sy = y * step; sy < bottom; sy++) {
        for (let at = (sy * width + x * step) * 4; at < (sy * width + right) * 4; at += 4) {
          red += data[at];
          green += data[at + 1];
          blue += data[at + 2];
        }
      }
      const count = (bottom - y * step) * (right - x * step);
      const to = (y * w + x) * 4;
      small[to] = red / count;
      small[to + 1] = green / count;
      small[to + 2] = blue / count;
      small[to + 3] = 255;
    }
  }
  return { data: small, width: w, height: h };
}

interface Strokes {
  /** Pixels in strokes that belong to the region, not to artwork crossing it. */
  own: Uint8Array;
  /** Those that cross its border. */
  crossing: Uint8Array;
}

/** The letters, whichever of dark or light they are, with the outline drawn around them. */
function findStrokes(source: Raster, region: Area, glyph: number): Uint8Array {
  const { width, height } = source;
  const inside = new Uint8Array(width * height);
  const near = new Uint8Array(width * height);
  forEachPixel(region, width, height, (at) => {
    inside[at] = 1;
  });
  forEachPixel(grow(region, glyph * 0.35), width, height, (at) => {
    near[at] = 1;
  });
  const background = typicalColor(source, (at) => near[at] === 1 && inside[at] === 0);

  // Squares of about one character. Lettering has ink in all of them; artwork rarely does.
  const cells = splitIntoCells(region, glyph).map((cell) => {
    const pixels: number[] = [];
    forEachPixel(cell, width, height, (at) => pixels.push(at));
    return pixels;
  });
  const hasInk = (pixels: number[], strokes: Uint8Array) =>
    pixels.reduce((sum, at) => sum + strokes[at], 0) > pixels.length * 0.06;

  const candidates = [true, false].map((dark) => {
    const strokes = followStrokes(thinDetail(source, glyph, dark), inside, near, width, height);
    const covered = cells.filter((cell) => hasInk(cell, strokes.own)).length / cells.length;
    // Gaps between letters look like strokes too, but have the colour of what is around them.
    // Soft edges are paler than the ink itself.
    const color = typicalColor(source, (at) => strokes.own[at] === 1, dark ? 0.2 : 0.8);
    const contrast = distance(color, background);
    return { ...strokes, color, covered, contrast, score: covered ** 2 * (0.1 + contrast) };
  });
  const [ink, other] = candidates.sort((a, b) => b.score - a.score);
  if (ink.score === 0) return inside;

  // The outline of lettering often is a set of strokes of its own.
  const both = other.covered >= ink.covered * 0.7 && other.contrast > 0.2;
  let mask: Uint8Array = new Uint8Array(inside.length);
  for (const { own, crossing, color } of both ? [ink, other] : [ink]) {
    // Letters can touch the artwork: rather lose a little of that than leave them standing.
    for (let i = 0; i < mask.length; i++) if (own[i] || (crossing[i] && matches(source, i, color))) mask[i] = 1;
    for (const cell of cells) {
      if (!hasInk(cell, own)) for (const at of cell) if (crossing[at]) mask[at] = 1;
    }
  }
  // Soft edges, and what compression smears past them.
  mask = extreme(mask, width, height, Math.max(1, Math.min(3, Math.round(glyph * 0.05))), true);
  mask = addOutline(source, mask, glyph);
  // Specks left between strokes are no guide to the artwork.
  const speck = Math.max(1, Math.round(glyph * 0.08));
  return extreme(extreme(mask, width, height, speck, true), width, height, speck, false);
}

function splitIntoCells({ x, y, width, height }: Area, glyph: number): Area[] {
  const columns = Math.max(1, Math.round(width / glyph));
  const rows = Math.max(1, Math.round(height / glyph));
  return Array.from({ length: columns * rows }, (_, i) => ({
    x: x + ((i % columns) * width) / columns,
    y: y + (Math.floor(i / columns) * height) / rows,
    width: width / columns,
    height: height / rows,
  }));
}

/** How far each pixel stands out as part of something thinner than a pen stroke. */
function thinDetail({ data, width, height }: Raster, glyph: number, dark: boolean): Uint8Array {
  const reach = Math.max(2, Math.round(glyph * 0.12));
  const contrast = new Uint8Array(width * height);
  const channel = new Uint8Array(width * height);
  // Whatever stands out in blue also does in red or green.
  for (const c of [0, 1]) {
    for (let i = 0; i < channel.length; i++) channel[i] = dark ? data[i * 4 + c] : 255 - data[i * 4 + c];
    const closed = extreme(extreme(channel, width, height, reach, true), width, height, reach, false);
    for (let i = 0; i < channel.length; i++) contrast[i] = Math.max(contrast[i], closed[i] - channel[i]);
  }
  return contrast;
}

function followStrokes(
  contrast: Uint8Array,
  inside: Uint8Array,
  near: Uint8Array,
  width: number,
  height: number,
): Strokes {
  const own = new Uint8Array(contrast.length);
  const crossing = new Uint8Array(contrast.length);
  const seen = new Uint8Array(contrast.length);
  for (let start = 0; start < contrast.length; start++) {
    if (!inside[start] || seen[start] || contrast[start] < STRONG) continue;
    const stroke = [start];
    seen[start] = 1;
    let within = 0;
    for (let i = 0; i < stroke.length; i++) {
      const at = stroke[i];
      within += inside[at];
      eachNeighbour(at, width, height, (next) => {
        if (seen[next] || !near[next] || contrast[next] < WEAK) return;
        seen[next] = 1;
        stroke.push(next);
      });
    }
    // Letters may poke out of the region a little.
    if (within >= stroke.length * 0.85) {
      for (const at of stroke) own[at] = 1;
    } else {
      for (const at of stroke) crossing[at] = 1;
    }
  }
  return { own, crossing };
}

/** Lettering on artwork usually has an outline in one plain colour. Find it just outside the ink. */
function addOutline(source: Raster, ink: Uint8Array, glyph: number): Uint8Array {
  const { width, height } = source;
  const close = extreme(ink, width, height, 2, true);
  const reach = Math.max(3, Math.round(glyph * 0.2));
  const wide = extreme(ink, width, height, reach, true);
  const beyond = extreme(wide, width, height, 2, true);
  const isRim = (at: number) => close[at] === 1 && ink[at] === 0;
  const color = typicalColor(source, isRim);
  const share = (include: (at: number) => boolean) => {
    let all = 0;
    let same = 0;
    for (let i = 0; i < ink.length; i++) {
      if (!include(i)) continue;
      all += 1;
      if (matches(source, i, color)) same += 1;
    }
    return all ? same / all : 0;
  };
  const rim = share(isRim);
  if (rim < 0.5 || rim < share((at) => beyond[at] === 1 && wide[at] === 0) + 0.15) return ink;

  const mask = ink.slice();
  let front: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) front.push(i);
  for (let step = 0; step < reach; step++) {
    const next: number[] = [];
    for (const at of front) {
      eachNeighbour(at, width, height, (to) => {
        if (mask[to] || !matches(source, to, color)) return;
        mask[to] = 1;
        next.push(to);
      });
    }
    front = next;
  }
  return extreme(mask, width, height, 2, true);
}

type Color = [number, number, number];

/** Median of each channel, or another share of the way from the darkest to the lightest. */
function typicalColor({ data }: Raster, include: (at: number) => boolean, share = 0.5): Color {
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let total = 0;
  for (let i = 0; i < data.length / 4; i++) {
    if (!include(i)) continue;
    total += 1;
    for (let c = 0; c < 3; c++) counts[c][data[i * 4 + c]] += 1;
  }
  return counts.map((values) => {
    let sum = 0;
    return Math.max(0, values.findIndex((count) => (sum += count) >= total * share));
  }) as Color;
}

/** From 0 for the same colour to 1 for black against white. */
const distance = (a: Color, b: Color) => Math.max(...a.map((value, c) => Math.abs(value - b[c]))) / 255;

const matches = ({ data }: Raster, at: number, color: Color) =>
  Math.abs(data[at * 4] - color[0]) < 48 &&
  Math.abs(data[at * 4 + 1] - color[1]) < 48 &&
  Math.abs(data[at * 4 + 2] - color[2]) < 48;

/** Fill unknown pixels from ever coarser averages of the known ones. */
function fillSmoothly({ data, width, height }: Raster, unknown: Uint8Array): Float32Array {
  interface Level {
    width: number;
    height: number;
    color: Float32Array;
    weight: Float32Array;
  }
  const first: Level = {
    width,
    height,
    color: new Float32Array(width * height * 3),
    weight: new Float32Array(width * height),
  };
  for (let i = 0; i < unknown.length; i++) {
    if (unknown[i]) continue;
    first.weight[i] = 1;
    for (let c = 0; c < 3; c++) first.color[i * 3 + c] = data[i * 4 + c];
  }
  const levels = [first];
  for (let fine = first; fine.width > 1 || fine.height > 1; fine = levels[levels.length - 1]) {
    const w = (fine.width + 1) >> 1;
    const h = (fine.height + 1) >> 1;
    const coarse: Level = { width: w, height: h, color: new Float32Array(w * h * 3), weight: new Float32Array(w * h) };
    for (let y = 0; y < fine.height; y++) {
      for (let x = 0; x < fine.width; x++) {
        const from = y * fine.width + x;
        const to = (y >> 1) * w + (x >> 1);
        const weight = fine.weight[from];
        coarse.weight[to] += weight;
        for (let c = 0; c < 3; c++) coarse.color[to * 3 + c] += fine.color[from * 3 + c] * weight;
      }
    }
    for (let i = 0; i < coarse.weight.length; i++) {
      if (!coarse.weight[i]) continue;
      for (let c = 0; c < 3; c++) coarse.color[i * 3 + c] /= coarse.weight[i];
      coarse.weight[i] = Math.min(1, coarse.weight[i]);
    }
    levels.push(coarse);
  }

  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l];
    const coarse = levels[l + 1];
    for (let y = 0; y < fine.height; y++) {
      for (let x = 0; x < fine.width; x++) {
        const at = y * fine.width + x;
        const missing = 1 - fine.weight[at];
        if (missing <= 0) continue;
        // Bilinear, so that no blocks show.
        const cx = Math.max(0, (x - 0.5) / 2);
        const cy = Math.max(0, (y - 0.5) / 2);
        const x0 = Math.floor(cx);
        const y0 = Math.floor(cy);
        const x1 = Math.min(x0 + 1, coarse.width - 1);
        const y1 = Math.min(y0 + 1, coarse.height - 1);
        const fx = cx - x0;
        const fy = cy - y0;
        for (let c = 0; c < 3; c++) {
          const value = (px: number, py: number) => coarse.color[(py * coarse.width + px) * 3 + c];
          const top = value(x0, y0) * (1 - fx) + value(x1, y0) * fx;
          const bottom = value(x0, y1) * (1 - fx) + value(x1, y1) * fx;
          const smooth = top * (1 - fy) + bottom * fy;
          fine.color[at * 3 + c] = fine.color[at * 3 + c] * (1 - missing) + smooth * missing;
        }
      }
    }
  }
  return first.color;
}

/**
 * Continue screentone, hatching and grain across the erased strokes. Working inwards,
 * each pixel copies the detail of the known pixel whose surroundings look most alike,
 * trying first the places its neighbours were copied from.
 */
function addTexture({ data, width, height }: Raster, base: Float32Array, mask: Uint8Array, unknown: Uint8Array, region: Area): Float32Array {
  const detail = new Float32Array(width * height * 3);
  const light = new Float32Array(width * height);
  const known: number[] = [];
  for (let i = 0; i < unknown.length; i++) {
    if (unknown[i]) continue;
    for (let c = 0; c < 3; c++) detail[i * 3 + c] = data[i * 4 + c] - base[i * 3 + c];
    light[i] = 0.3 * detail[i * 3] + 0.6 * detail[i * 3 + 1] + 0.1 * detail[i * 3 + 2];
    const x = i % width;
    const y = (i / width) | 0;
    const roomy = x >= PATCH_RADIUS && y >= PATCH_RADIUS && x < width - PATCH_RADIUS && y < height - PATCH_RADIUS;
    const outside =
      x < region.x || y < region.y || x > region.x + region.width || y > region.y + region.height;
    if (roomy && outside) known.push(i);
  }
  const variance = known.reduce((sum, i) => sum + light[i] ** 2, 0) / Math.max(1, known.length);
  const textured = known.length > 200 && Math.sqrt(variance) > TEXTURE;

  if (textured) {
    const ready = new Uint8Array(unknown.length);
    for (let i = 0; i < ready.length; i++) ready[i] = unknown[i] ? 0 : 1;
    const origin = new Int32Array(unknown.length).fill(-1);
    const random = randomNumbers();
    // Every other pixel of the surroundings tells as much as all of them.
    const around: Array<[number, number]> = [];
    for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy++) {
      for (let dx = -PATCH_RADIUS; dx <= PATCH_RADIUS; dx++) if ((dx + dy) % 2 === 0) around.push([dx, dy]);
    }
    // Known pixels around the one being filled: their offset, and their detail.
    const offsets = new Int32Array(around.length);
    const details = new Float32Array(around.length);
    let count = 0;
    const lookAround = (at: number) => {
      const x = at % width;
      const y = (at / width) | 0;
      count = 0;
      for (const [dx, dy] of around) {
        if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height) continue;
        const offset = dy * width + dx;
        if (!ready[at + offset]) continue;
        offsets[count] = offset;
        details[count] = light[at + offset];
        count += 1;
      }
    };
    const difference = (candidate: number, limit: number) => {
      let sum = 0;
      const worst = limit * count;
      for (let i = 0; i < count; i++) {
        const there = candidate + offsets[i];
        // Places next to other gaps are fine to copy from, just not preferred.
        const gap = unknown[there] ? 40 : details[i] - light[there];
        sum += gap * gap;
        if (sum > worst) return Infinity;
      }
      return count ? sum / count : Infinity;
    };

    for (const at of inwards(mask, width, height)) {
      lookAround(at);
      let best = -1;
      let bestScore = Infinity;
      const consider = (candidate: number) => {
        if (candidate === best) return;
        const score = difference(candidate, bestScore);
        if (score < bestScore) {
          best = candidate;
          bestScore = score;
        }
      };
      eachNeighbour(at, width, height, (next) => {
        if (origin[next] < 0) return;
        const candidate = origin[next] + at - next;
        const x = candidate % width;
        const y = (candidate / width) | 0;
        const roomy = x >= PATCH_RADIUS && y >= PATCH_RADIUS && x < width - PATCH_RADIUS && y < height - PATCH_RADIUS;
        if (candidate >= 0 && roomy && !unknown[candidate]) consider(candidate);
      });
      const tries = best < 0 ? 40 : 4;
      for (let i = 0; i < tries; i++) consider(known[(random() * known.length) | 0]);
      // Nothing alike nearby: a smooth fill is less noticeable than a wrong detail.
      if (best < 0 || bestScore > variance) continue;
      origin[at] = best;
      for (let c = 0; c < 3; c++) detail[at * 3 + c] = detail[best * 3 + c];
      light[at] = light[best];
      ready[at] = 1;
    }
  }
  for (let i = 0; i < detail.length; i++) detail[i] += base[i];
  return detail;
}

/** Masked pixels, from the edge of the mask to its middle. */
function inwards(mask: Uint8Array, width: number, height: number): number[] {
  const queued = new Uint8Array(mask.length);
  const order: number[] = [];
  for (let at = 0; at < mask.length; at++) {
    if (!mask[at]) continue;
    let edge = false;
    eachNeighbour(at, width, height, (next) => {
      edge ||= !mask[next];
    });
    if (!edge) continue;
    queued[at] = 1;
    order.push(at);
  }
  for (let i = 0; i < order.length; i++) {
    eachNeighbour(order[i], width, height, (next) => {
      if (!mask[next] || queued[next]) return;
      queued[next] = 1;
      order.push(next);
    });
  }
  return order;
}

/** The largest or smallest value within `radius`, as a square window. */
function extreme(values: Uint8Array, width: number, height: number, radius: number, largest: boolean): Uint8Array {
  // van Herk's method: two running extremes per block, whatever the radius.
  const span = radius * 2 + 1;
  const pass = (from: Uint8Array, length: number, lines: number, step: number, lineStep: number) => {
    const to = new Uint8Array(from.length);
    const padded = new Uint8Array(length + radius * 2);
    const ahead = new Uint8Array(padded.length);
    const behind = new Uint8Array(padded.length);
    const flip = largest ? 0 : 255;
    for (let line = 0; line < lines; line++) {
      const start = line * lineStep;
      for (let i = 0; i < length; i++) padded[i + radius] = from[start + i * step] ^ flip;
      for (let block = 0; block < padded.length; block += span) {
        const end = Math.min(block + span, padded.length);
        let value = 0;
        for (let i = block; i < end; i++) {
          if (padded[i] > value) value = padded[i];
          ahead[i] = value;
        }
        value = 0;
        for (let i = end - 1; i >= block; i--) {
          if (padded[i] > value) value = padded[i];
          behind[i] = value;
        }
      }
      for (let i = 0; i < length; i++) {
        const a = behind[i];
        const b = ahead[i + span - 1];
        to[start + i * step] = (a > b ? a : b) ^ flip;
      }
    }
    return to;
  };
  return pass(pass(values, width, height, 1, width), height, width, width, 1);
}

/** Two running averages in each direction. */
function blur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const pass = (from: Float32Array, length: number, lines: number, step: number, lineStep: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line++) {
      for (let c = 0; c < 3; c++) {
        const at = (i: number) => (line * lineStep + clamp(i, length) * step) * 3 + c;
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += from[at(i)];
        for (let i = 0; i < length; i++) {
          to[at(i)] = sum / (radius * 2 + 1);
          sum += from[at(i + radius + 1)] - from[at(i - radius)];
        }
      }
    }
    return to;
  };
  let result = values;
  for (let i = 0; i < 2; i++) result = pass(pass(result, width, height, 1, width), height, width, width, 1);
  return result;
}

export function grow({ x, y, width, height }: Area, by: number): Area {
  return { x: x - by, y: y - by, width: width + by * 2, height: height + by * 2 };
}

function forEachPixel(area: Area, width: number, height: number, visit: (at: number) => void): void {
  const right = Math.min(width, Math.ceil(area.x + area.width));
  const bottom = Math.min(height, Math.ceil(area.y + area.height));
  for (let y = Math.max(0, Math.floor(area.y)); y < bottom; y++) {
    for (let x = Math.max(0, Math.floor(area.x)); x < right; x++) visit(y * width + x);
  }
}

function eachNeighbour(at: number, width: number, height: number, visit: (next: number) => void): void {
  const x = at % width;
  const y = (at / width) | 0;
  if (x > 0) visit(at - 1);
  if (x < width - 1) visit(at + 1);
  if (y > 0) visit(at - width);
  if (y < height - 1) visit(at + width);
}

const clamp = (n: number, length: number) => (n < 0 ? 0 : n >= length ? length - 1 : n);

/** Repeatable, so the same picture always gives the same result. */
function randomNumbers(): () => number {
  let seed = 1;
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}
