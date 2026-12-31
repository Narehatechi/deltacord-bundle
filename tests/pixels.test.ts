import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";

import { crop, decodePng, dropBackground, encodePng, fromBase64, inflate, type Pixels, visitorFrames } from "../src/core/deltacord/pixels.ts";

const picture = (width: number, height: number, at: (x: number, y: number) => number[]): Pixels => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
    return { width, height, data };
};
const px = (p: Pixels, x: number, y: number) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];

test("fromBase64 undoes base64, line breaks included", () => {
    for (const len of [0, 1, 2, 3, 100, 5000]) {
        const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 91) & 255);
        const text = Buffer.from(bytes).toString("base64").replace(/(.{76})/g, "$1\n");
        assert.deepEqual(fromBase64(text), bytes);
    }
});

test("inflate reads every kind of block", () => {
    const text = new TextEncoder().encode("Hello, my child. ".repeat(3000) + Array.from({ length: 5000 }, (_, i) => i * i).join());
    for (const options of [{ level: 0 }, { level: 9 }, { strategy: 4 }]) {
        assert.deepEqual(inflate(new Uint8Array(deflateSync(text, options)), text.length), text);
    }
    assert.throws(() => inflate(new Uint8Array(deflateSync(text)).slice(0, 200), text.length), /damaged/);
});

test("a picture survives being written and read, few colours or many", () => {
    const few = picture(5, 3, (x, y) => (x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
    const many = picture(40, 40, (x, y) => [x * 6, y * 6, (x * y) & 255, 255]);
    for (const p of [few, many]) assert.deepEqual(decodePng(encodePng(p)), p);
});

test("enlarging makes every pixel the same whole size", () => {
    const p = picture(3, 2, (x, y) => [x * 100, y * 100, 0, 255]);
    const big = decodePng(encodePng(p, 4));
    assert.deepEqual([big.width, big.height], [12, 8]);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) assert.deepEqual(px(big, x, y), px(p, x >> 2, y >> 2));
});

test("dropBackground clears only what touches the edge", () => {
    // A white ring on purple, with purple inside it.
    const ring = picture(7, 7, (x, y) => Math.max(Math.abs(x - 3), Math.abs(y - 3)) === 2 ? [255, 255, 255, 255] : [195, 134, 255, 255]);
    const cut = dropBackground(ring);
    assert.equal(px(cut, 0, 0)[3], 0);
    assert.equal(px(cut, 1, 1)[3], 255);
    assert.equal(px(cut, 3, 3)[3], 255);
});

test("visitorFrames knows the sheet, takes one sprite, and refuses the rest", () => {
    assert.deepEqual(visitorFrames(picture(520, 1236, () => [1, 2, 3, 255])).map(f => [f.width, f.height]), [[72, 102], [72, 102]]);
    assert.equal(visitorFrames(picture(40, 60, () => [1, 2, 3, 255])).length, 1);
    // The black sheet: speckled background goes, black inside the drawing stays, and it gets an outline.
    const [first, second] = visitorFrames(picture(600, 685, (x, y) => {
        const fx = x - 19, fy = y - 25;
        const ring = fx >= 0 && fx < 57 && fy >= 0 && fy < 103 && (fx < 2 || fx > 54 || fy < 2 || fy > 100);
        return ring ? [250, 252, 255, 255] : [(x * y) % 20, 3, 5, 255];
    }));
    assert.deepEqual([first.width, first.height, second.width, second.height], [61, 107, 61, 107]);
    assert.deepEqual([0, 1, 2, 30].map(x => px(first, x, 50)), [[0, 0, 0, 0], [0, 0, 0, 255], [255, 255, 255, 255], [0, 0, 0, 255]]);
    assert.throws(() => visitorFrames(picture(600, 684, () => [1, 2, 3, 255])), /original size/);
    assert.throws(() => crop(picture(4, 4, () => [0, 0, 0, 0]), { x: 2, y: 0, w: 4, h: 4 }), /outside/);
});
