/**
 * Pixel art, kept sharp: reads a PNG, cuts sprites out of a sheet, drops the background, and
 * writes them back enlarged by a whole number, so every pixel is the same size on screen.
 * (Android smooths pictures it enlarges itself, which blurs pixel art.)
 *
 * Plain functions with no Discord imports, tested in tests/pixels.test.ts.
 */

/** A picture as red, green, blue, alpha bytes. */
export interface Pixels { width: number; height: number; data: Uint8Array; }
export interface Rect { x: number; y: number; w: number; h: number; }

/** The biggest picture read, in pixels: enough for any sprite sheet, without freezing the phone. */
const MAX_PIXELS = 4_000_000;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_VALUES = (() => {
    const t = new Uint8Array(128).fill(255);
    for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i;
    return t;
})();

export function fromBase64(text: string): Uint8Array {
    const out = new Uint8Array(Math.floor(text.length * 3 / 4) + 3);
    let bits = 0, have = 0, n = 0;
    for (let i = 0; i < text.length; i++) {
        const v = B64_VALUES[text.charCodeAt(i) & 127];
        if (v === 255) continue; // line breaks and padding
        bits = ((bits << 6) | v) & 0xFFFFFF;
        have += 6;
        if (have >= 8) {
            have -= 8;
            out[n++] = (bits >> have) & 255;
        }
    }
    return out.slice(0, n);
}

// ------------------------------------------------------------------ inflate

interface Huffman { counts: Uint16Array; symbols: Uint16Array; }

function huffman(lengths: ArrayLike<number>): Huffman {
    const counts = new Uint16Array(16);
    for (let i = 0; i < lengths.length; i++) counts[lengths[i]]++;
    counts[0] = 0;
    const offsets = new Uint16Array(16);
    for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
    const symbols = new Uint16Array(lengths.length);
    for (let i = 0; i < lengths.length; i++) if (lengths[i]) symbols[offsets[lengths[i]]++] = i;
    return { counts, symbols };
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Unpacks zlib data (what PNGs hold) into exactly `size` bytes. */
export function inflate(src: Uint8Array, size: number): Uint8Array {
    const damaged = () => new Error("That picture is damaged");
    const out = new Uint8Array(size);
    let at = 2, n = 0, buffer = 0, have = 0; // skip the two-byte zlib header

    const bits = (count: number) => {
        while (have < count) {
            if (at >= src.length) throw damaged();
            buffer |= src[at++] << have;
            have += 8;
        }
        const value = buffer & ((1 << count) - 1);
        buffer >>>= count;
        have -= count;
        return value;
    };
    const symbol = (h: Huffman) => {
        let code = 0, first = 0, index = 0;
        for (let len = 1; len < 16; len++) {
            code |= bits(1);
            const count = h.counts[len];
            if (code - count < first) return h.symbols[index + (code - first)];
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        throw damaged();
    };

    let last = 0;
    while (!last) {
        last = bits(1);
        const type = bits(2);
        if (type === 0) {
            buffer = have = 0;
            const len = src[at] | (src[at + 1] << 8);
            at += 4;
            if (at + len > src.length || n + len > size) throw damaged();
            out.set(src.subarray(at, at + len), n);
            at += len;
            n += len;
            continue;
        }
        let literals: Huffman, distances: Huffman;
        if (type === 1) {
            const l = new Uint8Array(288).fill(8);
            l.fill(9, 144, 256).fill(7, 256, 280);
            literals = huffman(l);
            distances = huffman(new Uint8Array(30).fill(5));
        } else if (type === 2) {
            const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
            const cl = new Uint8Array(19);
            for (let i = 0; i < nc; i++) cl[ORDER[i]] = bits(3);
            const codes = huffman(cl);
            const lengths = new Uint8Array(nl + nd);
            for (let i = 0; i < nl + nd;) {
                const s = symbol(codes);
                if (s < 16) {
                    lengths[i++] = s;
                    continue;
                }
                if (s === 16 && !i) throw damaged();
                const value = s === 16 ? lengths[i - 1] : 0;
                let repeat = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7);
                if (i + repeat > nl + nd) throw damaged();
                while (repeat--) lengths[i++] = value;
            }
            literals = huffman(lengths.subarray(0, nl));
            distances = huffman(lengths.subarray(nl));
        } else throw damaged();

        for (; ;) {
            const s = symbol(literals);
            if (s === 256) break;
            if (s < 256) {
                if (n >= size) throw damaged();
                out[n++] = s;
                continue;
            }
            if (s > 285) throw damaged();
            const len = LEN_BASE[s - 257] + bits(LEN_EXTRA[s - 257]);
            const d = symbol(distances);
            if (d > 29) throw damaged();
            const back = DIST_BASE[d] + bits(DIST_EXTRA[d]);
            if (back > n || n + len > size) throw damaged();
            for (let i = 0; i < len; i++, n++) out[n] = out[n - back];
        }
    }
    if (n !== size) throw damaged();
    return out;
}

// ---------------------------------------------------------------------- PNG

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

export function decodePng(file: Uint8Array): Pixels {
    if (file[0] !== 0x89 || file[1] !== 0x50 || file[2] !== 0x4E || file[3] !== 0x47) throw new Error("That isn't a PNG picture");
    let width = 0, height = 0, depth = 8, color = 6;
    let palette: Uint8Array | undefined, alpha: Uint8Array | undefined;
    const parts: Uint8Array[] = [];
    for (let i = 8; i + 8 <= file.length;) {
        const len = u32(file, i);
        const type = String.fromCharCode(file[i + 4], file[i + 5], file[i + 6], file[i + 7]);
        const body = file.subarray(i + 8, i + 8 + len);
        if (type === "IHDR") {
            width = u32(body, 0);
            height = u32(body, 4);
            depth = body[8];
            color = body[9];
            if (body[12]) throw new Error("Interlaced PNGs aren't supported; save it as a normal PNG");
        } else if (type === "PLTE") palette = body;
        else if (type === "tRNS") alpha = body;
        else if (type === "IDAT") parts.push(body);
        else if (type === "IEND") break;
        i += len + 12;
    }
    const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color];
    if (!width || !height || !channels || !parts.length) throw new Error("That picture is damaged");
    if (width * height > MAX_PIXELS) throw new Error("That picture is too big");

    const packed = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
    let at = 0;
    for (const p of parts) {
        packed.set(p, at);
        at += p.length;
    }
    const bpp = Math.max(1, channels * depth >> 3);
    const stride = Math.ceil(width * channels * depth / 8);
    const raw = inflate(packed, (stride + 1) * height);

    // Undo each row's filter.
    const rows = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const from = y * (stride + 1) + 1, to = y * stride;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? rows[to + x - bpp] : 0;
            const b = y ? rows[to + x - stride] : 0;
            const c = x >= bpp && y ? rows[to + x - stride - bpp] : 0;
            let add = 0;
            if (filter === 1) add = a;
            else if (filter === 2) add = b;
            else if (filter === 3) add = (a + b) >> 1;
            else if (filter === 4) {
                const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
                add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            rows[to + x] = raw[from + x] + add;
        }
    }

    // Whatever kind of PNG it is, end up with plain RGBA.
    const data = new Uint8Array(width * height * 4);
    const max = (1 << Math.min(depth, 8)) - 1;
    const sample = (y: number, i: number) => {
        const row = y * stride;
        if (depth === 8) return rows[row + i];
        if (depth === 16) return rows[row + i * 2];
        const bit = i * depth;
        return (rows[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4, i = x * channels;
        data[o + 3] = 255;
        if (color === 3) {
            const p = sample(y, i);
            data[o] = palette?.[p * 3] ?? 0;
            data[o + 1] = palette?.[p * 3 + 1] ?? 0;
            data[o + 2] = palette?.[p * 3 + 2] ?? 0;
            data[o + 3] = alpha?.[p] ?? 255;
        } else if (color === 0 || color === 4) {
            data[o] = data[o + 1] = data[o + 2] = sample(y, i) * 255 / max;
            if (color === 4) data[o + 3] = sample(y, i + 1);
        } else {
            for (let c = 0; c < channels; c++) data[o + c] = sample(y, i + c);
        }
    }
    return { width, height, data };
}

export function crop(src: Pixels, r: Rect): Pixels {
    if (r.x < 0 || r.y < 0 || r.x + r.w > src.width || r.y + r.h > src.height) throw new Error("That sprite is outside the picture");
    const data = new Uint8Array(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) {
        const from = ((r.y + y) * src.width + r.x) * 4;
        data.set(src.data.subarray(from, from + r.w * 4), y * r.w * 4);
    }
    return { width: r.w, height: r.h, data };
}

/**
 * Makes the background see-through: everything of the top-left corner's colour that's connected
 * to the picture's edge. The same colour inside the drawing stays.
 */
export function dropBackground(src: Pixels, tolerance = 12): Pixels {
    const { width, height } = src;
    const data = src.data.slice();
    if (data[3] === 0) return { width, height, data }; // see-through already
    const [r, g, b] = data;
    const isBackground = (p: number) => data[p * 4 + 3] !== 0
        && Math.abs(data[p * 4] - r) <= tolerance
        && Math.abs(data[p * 4 + 1] - g) <= tolerance
        && Math.abs(data[p * 4 + 2] - b) <= tolerance;
    const todo: number[] = [];
    const visit = (p: number) => {
        if (!isBackground(p)) return;
        data[p * 4 + 3] = 0;
        todo.push(p);
    };
    for (let x = 0; x < width; x++) {
        visit(x);
        visit((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
        visit(y * width);
        visit(y * width + width - 1);
    }
    while (todo.length) {
        const p = todo.pop()!;
        const x = p % width;
        if (x > 0) visit(p - 1);
        if (x < width - 1) visit(p + 1);
        if (p >= width) visit(p - width);
        if (p < width * (height - 1)) visit(p + width);
    }
    return { width, height, data };
}

const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function chunk(type: string, body: Uint8Array): Uint8Array {
    const out = new Uint8Array(body.length + 12);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    let crc = 0xFFFFFFFF;
    for (let i = 4; i < body.length + 8; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
    view.setUint32(body.length + 8, (crc ^ 0xFFFFFFFF) >>> 0);
    return out;
}

/** Writes a PNG with every pixel `scale` times bigger (a whole number). */
export function encodePng(src: Pixels, scale = 1): Uint8Array {
    scale = Math.max(1, Math.round(scale));
    const width = src.width * scale, height = src.height * scale;

    // Sprites have few colours: a palette keeps the file small.
    const palette = new Map<number, number>();
    const indexes = new Uint8Array(src.width * src.height);
    let small = true;
    for (let p = 0; p < indexes.length && small; p++) {
        const o = p * 4;
        const key = src.data[o + 3] === 0 ? 0 : ((src.data[o] << 24) | (src.data[o + 1] << 16) | (src.data[o + 2] << 8) | src.data[o + 3]) >>> 0;
        let i = palette.get(key);
        if (i === undefined) {
            if (palette.size === 256) {
                small = false;
                break;
            }
            palette.set(key, i = palette.size);
        }
        indexes[p] = i;
    }

    const size = small ? 1 : 4;
    const stride = width * size + 1;
    const raw = new Uint8Array(stride * height);
    for (let y = 0; y < src.height; y++) {
        const start = y * scale * stride;
        for (let x = 0; x < width; x++) {
            const p = y * src.width + Math.floor(x / scale);
            if (small) raw[start + 1 + x] = indexes[p];
            else for (let c = 0; c < 4; c++) raw[start + 1 + x * 4 + c] = src.data[p * 4 + c];
        }
        for (let i = 1; i < scale; i++) raw.copyWithin(start + i * stride, start, start + stride);
    }

    // Stored as is (no compression): quick to write, and the files are small and few.
    const blocks = Math.ceil(raw.length / 65535);
    const packed = new Uint8Array(raw.length + blocks * 5 + 6);
    packed[0] = 0x78;
    packed[1] = 0x01;
    let at = 2, a = 1, b = 0;
    for (let i = 0; i < raw.length; i += 65535) {
        const len = Math.min(65535, raw.length - i);
        packed[at++] = i + len >= raw.length ? 1 : 0;
        packed[at++] = len & 255;
        packed[at++] = len >> 8;
        packed[at++] = ~len & 255;
        packed[at++] = (~len >> 8) & 255;
        packed.set(raw.subarray(i, i + len), at);
        at += len;
    }
    for (let i = 0; i < raw.length; i++) {
        a = (a + raw[i]) % 65521;
        b = (b + a) % 65521;
    }
    new DataView(packed.buffer).setUint32(at, ((b << 16) | a) >>> 0);

    const head = new Uint8Array(13);
    const view = new DataView(head.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    head[8] = 8;
    head[9] = small ? 3 : 6;
    const chunks = [Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk("IHDR", head)];
    if (small) {
        const colors = new Uint8Array(palette.size * 3), alphas = new Uint8Array(palette.size);
        for (const [key, i] of palette) {
            colors[i * 3] = key >>> 24;
            colors[i * 3 + 1] = (key >>> 16) & 255;
            colors[i * 3 + 2] = (key >>> 8) & 255;
            alphas[i] = key & 255;
        }
        chunks.push(chunk("PLTE", colors), chunk("tRNS", alphas));
    }
    chunks.push(chunk("IDAT", packed), chunk("IEND", new Uint8Array(0)));
    const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
    let o = 0;
    for (const c of chunks) {
        out.set(c, o);
        o += c.length;
    }
    return out;
}

// ------------------------------------------------------------------- sheets

/** The purple sprite sheet Deltacord knows the layout of: standing, mouth closed and mouth open. */
const KNOWN_SHEET = { width: 520, height: 1236, frames: [{ x: 150, y: 17, w: 72, h: 102 }, { x: 224, y: 17, w: 72, h: 102 }] };

/** The fan-made black sheet, the same two poses, with a 2 pixel margin for the outline. */
const BLACK_SHEET = { width: 600, height: 685, frames: [{ x: 17, y: 23, w: 61, h: 107 }, { x: 92, y: 23, w: 61, h: 107 }] };

/** Takes out the faint speckles a picture gets from being saved as a JPEG: near black is black, near white is white. */
function clean(src: Pixels): Pixels {
    const data = src.data.slice();
    for (let o = 0; o < data.length; o += 4) {
        const low = Math.min(data[o], data[o + 1], data[o + 2]), high = Math.max(data[o], data[o + 1], data[o + 2]);
        if (high < 56) data[o] = data[o + 1] = data[o + 2] = 0;
        else if (low > 160) data[o] = data[o + 1] = data[o + 2] = 255;
    }
    return { ...src, data };
}

/** A one pixel black outline, so white drawings show on light themes too. */
function outline(src: Pixels): Pixels {
    const { width, height } = src;
    const data = src.data.slice();
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && src.data[(y * width + x) * 4 + 3] !== 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (solid(x, y)) continue;
        if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) data.set([0, 0, 0, 255], (y * width + x) * 4);
    }
    return { width, height, data };
}

/** The visitor's pictures out of what was picked: two frames of a known sheet, or one sprite. */
export function visitorFrames(sheet: Pixels): Pixels[] {
    if (sheet.width === KNOWN_SHEET.width && sheet.height === KNOWN_SHEET.height) {
        return KNOWN_SHEET.frames.map(f => {
            // The drawing never uses the sheet's purple, so gaps closed off by the outline go too.
            const cut = crop(sheet, f);
            const [r, g, b] = cut.data;
            const out = dropBackground(cut);
            for (let o = 0; o < out.data.length; o += 4) {
                if (out.data[o] === r && out.data[o + 1] === g && out.data[o + 2] === b) out.data[o + 3] = 0;
            }
            return out;
        });
    }
    if (sheet.width === BLACK_SHEET.width && sheet.height === BLACK_SHEET.height) {
        return BLACK_SHEET.frames.map(f => outline(dropBackground(clean(crop(sheet, f)), 0)));
    }
    if (sheet.width > 256 || sheet.height > 256) {
        throw new Error("Pick the purple sheet (520 × 1236) or the black one (600 × 685) at its original size, or one sprite cut out on its own (up to 256 × 256)");
    }
    return [dropBackground(sheet)];
}
