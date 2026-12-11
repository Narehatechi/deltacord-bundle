/**
 * Themes you make yourself in Deltacord's theme editor.
 *
 * A custom theme is just a palette (the same ~19 named colours Deltacord's own themes are made
 * of) plus a name and an optional background picture. It's turned into a full theme the same way
 * the built-in ones are: fitted to every colour key the running Discord version has.
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import chroma from "chroma-js";

import { buildTheme, Palette, VARIANTS } from "./builtin/deltarune";
import { VendettaThemeManifest } from "./colors/types";

export const CUSTOM_PREFIX = "deltacord://custom/";

export interface CustomTheme {
    id: string;
    name: string;
    description?: string;
    palette: Palette;
    background?: { url: string; alpha: number; } | null;
    /** Which theme it started from (for "reset to"). */
    base?: string;
    updatedAt?: number;
}

export const customThemes = wrapSync(createStorage<Record<string, CustomTheme>>(createMMKVBackend("DELTACORD_CUSTOM_THEMES")));

export const isCustomThemeId = (id?: string | null) => !!id && id.startsWith(CUSTOM_PREFIX);

/** A new id from a name ("My Theme" -> deltacord://custom/my-theme, made unique). */
export function newCustomId(name: string): string {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "theme";
    let id = CUSTOM_PREFIX + slug;
    for (let i = 2; customThemes[id]; i++) id = `${CUSTOM_PREFIX}${slug}-${i}`;
    return id;
}

/** Themes you can start from: Deltacord's own. */
export const STARTERS = Object.values(VARIANTS).map(v => ({ id: v.id, name: v.name, palette: v.palette, background: v.background ?? null }));

/**
 * The grey ramp (what Discord's greys are remapped onto), made from the palette's backgrounds
 * and text colours so every grey in Discord follows your choices.
 */
export function rampFor(p: Palette): [number, string][] {
    const mix = (a: string, b: string, t: number) => chroma.mix(a, b, t, "lab").hex();
    return [
        [0, p.void], [0.06, p.void], [0.1, mix(p.void, p.bg1, 0.5)], [0.13, p.bg1], [0.17, p.bg2],
        [0.22, p.bg3], [0.28, p.bg4], [0.36, p.bg5], [0.46, p.disabled], [0.56, p.faint],
        [0.66, mix(p.faint, p.muted, 0.5)], [0.76, p.muted], [0.86, mix(p.muted, p.text, 0.6)],
        [0.94, mix(p.muted, p.text, 0.85)], [1, p.text],
    ];
}

/** The full theme for a custom one. */
export function buildCustomTheme(theme: CustomTheme): VendettaThemeManifest {
    const built = buildTheme({
        id: theme.id,
        name: theme.name,
        description: theme.description ?? "Made in Deltacord's theme editor.",
        palette: theme.palette,
        ramp: rampFor(theme.palette),
        background: theme.background?.url ? theme.background : undefined,
    });
    built.name = theme.name;
    built.description = theme.description ?? "Made in Deltacord's theme editor.";
    built.authors = [{ name: "You (theme editor)", id: "0" }] as any;
    return built;
}

/** Fixes up a palette from anywhere (a pack, an old version): every colour present and valid. */
export function cleanPalette(p: Partial<Palette> | undefined, fallback: Palette = VARIANTS.deltarune.palette): Palette {
    const out: any = {};
    for (const key of Object.keys(fallback) as (keyof Palette)[]) {
        const value = p?.[key];
        out[key] = typeof value === "string" && chroma.valid(value) ? chroma(value).hex() : fallback[key];
    }
    return out;
}

/** A main colour of a picture, as the module reports it. */
export interface PictureColor { hex: string; share: number; hue: number; sat: number; light: number; }

/**
 * A whole palette built around a picture: backgrounds in the picture's darkest common hue (kept
 * dark so text stays readable), text tinted to match, and the picture's boldest colours as the
 * accents. Danger, success and warning keep the starting theme's, so they still mean what they
 * should.
 */
export function paletteFromPicture(colors: PictureColor[], start: Palette): Palette {
    if (!colors.length) return start;
    const tinted = colors.filter(c => c.sat >= 0.15);
    // The hue of the picture's mood: its most common coloured part, else its most common part.
    const mood = (tinted[0] ?? colors[0]);
    const moodSat = Math.min(0.45, Math.max(0.12, mood.sat * 0.6));
    const bg = (l: number) => chroma.hsl(mood.hue, moodSat, l).hex();
    const vivid = [...tinted].sort((a, b) => (b.sat * (1 - Math.abs(b.light - 0.55))) - (a.sat * (1 - Math.abs(a.light - 0.55))));
    // Bright enough to read on the dark backgrounds.
    const lift = (hex: string, min = 0.55) => {
        const c = chroma(hex);
        const [h, s, l] = c.hsl();
        return chroma.hsl(Number.isNaN(h) ? mood.hue : h, Math.max(s, 0.55), Math.max(l, min)).hex();
    };
    const pick = (i: number, fallback: string) => vivid[i] ? lift(vivid[i].hex) : fallback;
    const accent = pick(0, start.accent);
    return {
        ...start,
        void: bg(0.03), bg1: bg(0.06), bg2: bg(0.09), bg3: bg(0.13), bg4: bg(0.18), bg5: bg(0.25),
        text: chroma.hsl(mood.hue, 0.25, 0.94).hex(),
        muted: chroma.hsl(mood.hue, 0.15, 0.72).hex(),
        faint: chroma.hsl(mood.hue, 0.12, 0.55).hex(),
        disabled: chroma.hsl(mood.hue, 0.1, 0.38).hex(),
        accent,
        yellow: pick(1, start.yellow),
        cyan: lift(chroma.mix(accent, "#4FD6FF", 0.55, "lab").hex(), 0.6),
        pink: pick(2, start.pink),
        purple: pick(3, start.purple),
        teal: pick(4, start.teal),
    };
}

/**
 * Share codes: a whole theme as one line of text to paste anywhere, like
 * deltacord-theme:1:My%20Theme:0a0a0f,....:0.3:https://…/bg.png
 * Pictures on your phone can't travel in a code, so only a picture link (https) is kept.
 */
const CODE = "deltacord-theme:1:";
const KEYS = Object.keys(VARIANTS.deltarune.palette) as (keyof Palette)[];

export function themeCode(theme: CustomTheme): string {
    const colors = KEYS.map(k => chroma(theme.palette[k]).hex().slice(1)).join(",");
    const bg = theme.background?.url && /^https:\/\//i.test(theme.background.url) ? theme.background : null;
    return `${CODE}${encodeURIComponent(theme.name)}:${colors}:${bg ? bg.alpha : ""}:${bg ? bg.url : ""}`;
}

export const hasLocalPicture = (theme: CustomTheme) => !!theme.background?.url && !/^https:\/\//i.test(theme.background.url);

/** A theme from a share code (found anywhere in the pasted text), or null if there isn't one. */
export function themeFromCode(text: string): CustomTheme | null {
    const at = text.indexOf(CODE);
    if (at < 0) return null;
    const rest = text.slice(at + CODE.length).trim().split(/\s/)[0];
    const [rawName, rawColors, rawAlpha, ...urlParts] = rest.split(":");
    const hexes = (rawColors ?? "").split(",");
    if (hexes.length !== KEYS.length || !hexes.every(h => /^[0-9a-f]{6}$/i.test(h))) return null;
    const palette = Object.fromEntries(KEYS.map((k, i) => [k, `#${hexes[i]}`])) as unknown as Palette;
    const url = urlParts.join(":");
    let name = "Shared theme";
    try {
        name = decodeURIComponent(rawName || "").slice(0, 60) || name;
    } catch { }
    return {
        id: newCustomId(name),
        name,
        description: "Shared with a Deltacord theme code.",
        palette: cleanPalette(palette),
        background: /^https:\/\//i.test(url) ? { url, alpha: Math.min(1, Math.max(0, Number(rawAlpha) || 0.3)) } : null,
    };
}
