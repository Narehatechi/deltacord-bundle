/**
 * Flair: a name colour (or two-colour gradient), a tag next to your name and an avatar
 * decoration, shown in the chat to everyone who uses Deltacord.
 *
 * Everyone's published flair is one list on GitHub (flair/flair.json), read when Discord starts
 * and every few hours. Your own flair shows on your screen as soon as you set it; to have
 * friends see it, "Publish" opens a GitHub issue with it filled in, and once it's added to the
 * list every Deltacord user sees it.
 *
 * It works by filling in fields Discord's own chat rows already have (usernameColor, roleColors,
 * tagText, avatarDecorationURL), so it looks like Discord's own name colours, BOT tags and
 * decorations.
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import { after } from "@lib/api/patcher";
import { findByName, findByStoreNameLazy } from "@metro/wrappers";
import { processColor } from "react-native";

const UserStore = findByStoreNameLazy("UserStore");

const REPO = "https://raw.githubusercontent.com/Narehatechi/deltacord-bundle/main/flair";
export const FLAIR_LIST = `${REPO}/flair.json`;
export const PUBLISH = "https://github.com/Narehatechi/deltacord-bundle/issues/new";

export const DECORATIONS: { id: string; name: string; }[] = [
    { id: "starry-ring", name: "Starry ring" },
    { id: "heart-ring", name: "Heart ring" },
    { id: "pixel-crown", name: "Pixel crown" },
    { id: "sparkles", name: "Sparkles" },
    { id: "dark-glow", name: "Dark glow" },
    { id: "flame-ring", name: "Flame ring" },
    { id: "snowflakes", name: "Snowflakes" },
    { id: "rainbow-ring", name: "Rainbow ring" },
];
export const decorationUrl = (id: string) => `${REPO}/decorations/${id}.png`;

export interface Flair {
    /** One colour, or two for a gradient. */
    name?: string[];
    tag?: { text: string; bg: string; fg: string; };
    decoration?: string;
}

export const flairSettings = wrapSync(createStorage<{
    mine?: Flair;
    /** Show other people's flair (on by default). */
    showOthers?: boolean;
    /** Your own messages get a soft band in your name colour (only on your screen). */
    highlightMine?: boolean;
    /** Name gradients (experimental: Discord's gradient format isn't confirmed). */
    gradients?: boolean;
    /**
     * Set while a launch with flair is young. If it's still set at the next start, Discord closed
     * within half a minute with flair on, so flair pauses itself until you turn it back on.
     */
    armedAt?: number;
    /** Paused after Discord closed right after starting with flair on. */
    paused?: boolean;
    /** The list from GitHub, kept so flair shows straight away next start. */
    published?: Record<string, Flair>;
    fetchedAt?: number;
}>(createMMKVBackend("DELTACORD_FLAIR")));

export const flairStatus = { rows: 0, listed: 0, error: "", paused: false };

/** How long Discord has to stay open with flair on before the launch counts as safe. */
const SAFE_AFTER = 30_000;

const HEX = /^#[0-9a-f]{6}$/i;

/** Only well-formed flair is shown, whatever the list says. */
export function cleanFlair(f: any): Flair | null {
    if (!f || typeof f !== "object") return null;
    const out: Flair = {};
    if (Array.isArray(f.name)) {
        const colors = f.name.filter((c: any) => typeof c === "string" && HEX.test(c)).slice(0, 2);
        if (colors.length) out.name = colors;
    }
    if (f.tag && typeof f.tag.text === "string" && f.tag.text.trim()) {
        out.tag = {
            text: f.tag.text.trim().slice(0, 12),
            bg: HEX.test(f.tag.bg) ? f.tag.bg : "#FFFFFF",
            fg: HEX.test(f.tag.fg) ? f.tag.fg : "#000000",
        };
    }
    if (typeof f.decoration === "string" && DECORATIONS.some(d => d.id === f.decoration)) out.decoration = f.decoration;
    return Object.keys(out).length ? out : null;
}

export async function refreshFlairList(force = false) {
    if (!force && Date.now() - (flairSettings.fetchedAt ?? 0) < 4 * 3_600_000 && flairSettings.published) return;
    try {
        const res = await fetch(`${FLAIR_LIST}?t=${Math.floor(Date.now() / 600_000)}`);
        if (!res.ok) throw new Error(`GitHub said ${res.status}`);
        const data = await res.json();
        const users: Record<string, Flair> = {};
        for (const [id, f] of Object.entries<any>(data?.users ?? {})) {
            const clean = /^\d{15,21}$/.test(id) ? cleanFlair(f) : null;
            if (clean) users[id] = clean;
        }
        flairSettings.published = users;
        flairSettings.fetchedAt = Date.now();
        flairStatus.listed = Object.keys(users).length;
        flairStatus.error = "";
    } catch (e) {
        flairStatus.error = String((e as Error)?.message ?? e);
    }
}

function flairFor(authorId: string): Flair | null {
    const me = UserStore.getCurrentUser?.()?.id;
    if (authorId === me && flairSettings.mine) return cleanFlair(flairSettings.mine);
    if (flairSettings.showOthers === false) return null;
    return flairSettings.published?.[authorId] ?? null;
}

const color = (hex: string) => processColor(hex) as unknown as number;

function decorate(row: any) {
    const message = row.message;
    const authorId = message?.authorId;
    if (!authorId) return;
    const me = UserStore.getCurrentUser?.()?.id;
    if (flairSettings.highlightMine && String(authorId) === me && !row.backgroundHighlight) {
        const tint = cleanFlair(flairSettings.mine)?.name?.[0] ?? "#FFFFFF";
        row.backgroundHighlight = { backgroundColor: color(`${tint}1A`), gutterColor: color(tint) };
    }
    const f = flairFor(String(authorId));
    if (!f) return;
    if (f.name?.length) {
        message.usernameColor = color(f.name[0]);
        message.colorString = f.name[0];
        // Gradients are left out: writing Discord's role gradient field in a form its native chat
        // didn't expect closed Discord as soon as such a message was drawn.
    }
    // Discord's own tag (BOT, APP...) wins; flair only fills an empty spot.
    if (f.tag && !message.tagText) {
        message.tagText = f.tag.text;
        message.tagTextColor = color(f.tag.fg);
        message.tagBackgroundColor = color(f.tag.bg);
    }
    if (f.decoration) message.avatarDecorationURL = decorationUrl(f.decoration);
    flairStatus.rows++;
}

let unpatch: (() => void) | undefined;

/** Turns flair back on after it paused itself. */
export function resumeFlair() {
    flairSettings.paused = false;
    flairSettings.armedAt = undefined;
    flairStatus.paused = false;
}

export function startFlair() {
    if (unpatch) return;
    // The last launch with flair on closed within half a minute: something flair wrote made
    // Discord's chat close. Pause it so Discord opens, and say so in My flair.
    if (flairSettings.armedAt) {
        flairSettings.paused = true;
        flairSettings.armedAt = undefined;
    }
    if (flairSettings.paused) {
        flairStatus.paused = true;
        return;
    }
    flairSettings.armedAt = Date.now();
    setTimeout(() => void (flairSettings.armedAt = undefined), SAFE_AFTER);
    refreshFlairList();
    flairStatus.listed = Object.keys(flairSettings.published ?? {}).length;
    let RowManager = findByName("RowManager");
    if (!RowManager?.prototype?.generate) RowManager = findByName("RowManager", false)?.default;
    if (!RowManager?.prototype?.generate) {
        flairStatus.error = "Discord's chat rows weren't found";
        return;
    }
    let errors = 0;
    unpatch = after("generate", RowManager.prototype, (_: any[], row: any) => {
        try {
            if (row?.message) decorate(row);
        } catch (e) {
            if (++errors <= 3) console.error("[Deltacord] Flair couldn't style a row", e);
        }
    });
}

/** A GitHub issue with your flair filled in, for adding it to the list everyone sees. */
export function publishUrl(): string {
    const me = UserStore.getCurrentUser?.();
    const flair = cleanFlair(flairSettings.mine) ?? {};
    const body = [
        "Please add my flair to the list.",
        "",
        "```json",
        JSON.stringify({ [String(me?.id ?? "")]: flair }, null, 2),
        "```",
        "",
        `Discord: @${me?.username ?? "unknown"}`,
    ].join("\n");
    return `${PUBLISH}?labels=flair&title=${encodeURIComponent(`Flair for @${me?.username ?? "me"}`)}&body=${encodeURIComponent(body)}`;
}
