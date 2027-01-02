/**
 * Profile files (.deltaprofiles), the same ones Deltacord for PC makes, so profiles move between
 * your phone and your computer. No Discord imports; tested in tests/profiles.test.ts.
 */
import type { Collectible, ProfileData, SavedProfile } from "./plan";

/** Discord's number for a profile effect (the same as in plan.ts). */
const PROFILE_EFFECT = 1;

export interface ProfilesFile { format: "deltacord-profiles"; version: 1; exportedAt: number; profiles: PcProfile[]; }

/** A profile the way the PC version keeps it. */
export interface PcProfile {
    id: string; label: string; kind: "main" | "server"; guildId?: string; guildName?: string; userId: string; savedAt: number;
    data: Record<string, any>;
}
export interface Pictures { avatar?: string | null; banner?: string | null; }
/** A profile read from a file. Pictures are data URIs, or links still to be downloaded. */
export interface Imported { profile: SavedProfile; pictures: Pictures; }

/** Leaves out what's undefined, so "not saved" stays "not saved" in the file. */
const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export function toPc(p: SavedProfile, pictures: Pictures): PcProfile {
    const effect = p.collectibles?.find(c => c.type === PROFILE_EFFECT);
    return {
        id: p.id, label: p.label, kind: p.kind, guildId: p.guildId, guildName: p.guildName, userId: p.userId, savedAt: p.savedAt,
        data: defined({
            globalName: p.name,
            bio: p.bio,
            pronouns: p.pronouns,
            themeColors: p.themeColors,
            accentColor: p.accentColor,
            // A picture that couldn't be saved is left out, rather than exported as "no picture".
            avatarDataUrl: p.avatarHash === null ? null : pictures.avatar || undefined,
            bannerDataUrl: p.bannerHash === null ? null : pictures.banner || undefined,
            avatarDecoration: p.avatarDecoration,
            nameplate: p.nameplate,
            displayNameStyles: p.nameStyle && { ...p.nameStyle, font_id: p.nameStyle.fontId, effect_id: p.nameStyle.effectId },
            profileEffect: p.collectibles && (effect ? { skuId: effect.skuId, type: PROFILE_EFFECT } : null),
            primaryGuildId: p.primaryGuildId,
            customStatus: p.customStatus,
            status: p.presence,
            // Only the phone reads this one: effects and frames together.
            profileCollectibles: p.collectibles,
        }),
    };
}

const str = (v: unknown, max = 4000) => typeof v === "string" ? v.slice(0, max) : undefined;
const strOrNull = (v: unknown, max?: number) => v === null ? null : str(v, max);
const id = (v: unknown) => typeof v === "string" && /^\d{1,25}$/.test(v) ? v : undefined;
const color = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xFFFFFF ? v : undefined;
const colors = (v: unknown) => Array.isArray(v) ? v.map(color).filter((c): c is number => c !== undefined).slice(0, 8) : undefined;

/** Only pictures: a data URI, or a link to Discord's own servers. */
function picture(v: unknown): string | null | undefined {
    if (v === null) return null;
    if (typeof v !== "string") return undefined;
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
    if (/^https:\/\/(cdn|media)\.discordapp\.(com|net)\//.test(v)) return v;
    return undefined;
}

function dataFrom(d: any, kind: "main" | "server"): ProfileData {
    const style = d.displayNameStyles;
    const fontId = style?.fontId ?? style?.font_id, effectId = style?.effectId ?? style?.effect_id;
    const collectibles: Collectible[] | undefined = Array.isArray(d.profileCollectibles)
        ? d.profileCollectibles.filter((c: any) => id(c?.skuId)).map((c: any) => ({ skuId: c.skuId, type: Number(c.type) || PROFILE_EFFECT }))
        : d.profileEffect === undefined ? undefined
            : id(d.profileEffect?.skuId) ? [{ skuId: d.profileEffect.skuId, type: PROFILE_EFFECT }] : [];
    const data: ProfileData = {
        name: strOrNull(d.globalName, 100),
        bio: d.bio === null ? "" : str(d.bio),
        pronouns: d.pronouns === null ? "" : str(d.pronouns, 100),
        themeColors: d.themeColors === null ? null : colors(d.themeColors),
        avatarDecoration: d.avatarDecoration === null ? null
            : id(d.avatarDecoration?.skuId) && str(d.avatarDecoration.asset) ? { skuId: d.avatarDecoration.skuId, asset: d.avatarDecoration.asset } : undefined,
        nameplate: d.nameplate === null ? null
            : id(d.nameplate?.skuId) ? { skuId: d.nameplate.skuId, asset: str(d.nameplate.asset), label: str(d.nameplate.label), palette: str(d.nameplate.palette) } : undefined,
        nameStyle: style === null ? null
            : typeof fontId === "number" && typeof effectId === "number" ? { fontId, effectId, colors: colors(style.colors) ?? [] } : undefined,
        collectibles,
    };
    if (kind === "main") {
        data.accentColor = d.accentColor === null ? null : color(d.accentColor);
        data.primaryGuildId = d.primaryGuildId === null ? null : id(d.primaryGuildId);
        const s = d.customStatus;
        data.customStatus = s === null ? null : s && typeof s === "object"
            ? { text: str(s.text, 200) ?? "", emojiId: id(String(s.emojiId ?? "0")) ?? "0", emojiName: str(s.emojiName, 64) ?? "", expiresAtMs: id(String(s.expiresAtMs ?? "0")) ?? "0" }
            : undefined;
        if (["online", "idle", "dnd", "invisible"].includes(d.status)) data.presence = d.status;
    }
    return data;
}

/** Reads a profiles file from Deltacord on PC or phone. */
export function parseProfiles(json: string, newId: () => string): Imported[] {
    let file: any;
    try {
        file = JSON.parse(json.trim());
    } catch {
        throw new Error("That isn't a Deltacord profiles file");
    }
    if (file?.format !== "deltacord-profiles" || !Array.isArray(file.profiles)) throw new Error("That isn't a Deltacord profiles file");
    if (file.version > 1) throw new Error("That file is from a newer Deltacord. Update Deltacord first");

    const out: Imported[] = [];
    for (const p of file.profiles) {
        if (!p || typeof p.label !== "string" || !p.data || typeof p.data !== "object" || (p.kind !== "main" && p.kind !== "server")) continue;
        const avatar = picture(p.data.avatarDataUrl), banner = picture(p.data.bannerDataUrl);
        const me = newId();
        out.push({
            pictures: { avatar, banner },
            profile: {
                ...dataFrom(p.data, p.kind),
                // Pictures from a file have no Discord id yet; loading one gives it its first.
                avatarHash: avatar ? `file-${me}` : avatar,
                bannerHash: banner ? `file-${me}` : banner,
                id: me,
                label: p.label.slice(0, 100),
                kind: p.kind,
                userId: id(p.userId) ?? "",
                guildId: p.kind === "server" ? id(p.guildId) : undefined,
                guildName: p.kind === "server" ? str(p.guildName, 100) : undefined,
                savedAt: typeof p.savedAt === "number" ? p.savedAt : Date.now(),
                hasAvatarImage: !!avatar,
                hasBannerImage: !!banner,
            },
        });
    }
    if (!out.length) throw new Error("There are no profiles in that file");
    return out;
}
