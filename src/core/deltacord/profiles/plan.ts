/**
 * What a saved profile holds, and what has to be sent to Discord to put it on.
 *
 * The field names are the ones Discord's own profile editor sends (read from Discord 357's code):
 * - PATCH /users/@me                 global_name, avatar, avatar_decoration_sku_id, nameplate_sku_id, display_name_*
 * - PATCH /users/@me/profile         bio, pronouns, accent_color, theme_colors, banner, collectibles_sku_ids
 * - PATCH /guilds/:id/members/@me    nick, avatar, avatar_decoration_sku_id, collectibles, display_name_*
 * - PATCH /guilds/:id/profile/@me    bio, pronouns, theme_colors, banner, collectibles_sku_ids
 *
 * No Discord imports; tested in tests/profiles.test.ts.
 */

export interface Decoration { asset: string; skuId: string; }
export interface Nameplate { skuId: string; asset?: string; label?: string; palette?: string; type?: number; }
export interface NameStyle { fontId: number; effectId: number; colors: number[]; }
/** A profile effect (type 1) or another profile extra, like a frame. */
export interface Collectible { skuId: string; type: number; }
export interface CustomStatus { text: string; emojiId: string; emojiName: string; expiresAtMs: string; }
export type Presence = "online" | "idle" | "dnd" | "invisible";

export const PROFILE_EFFECT = 1;

/**
 * What a profile holds. A field that's missing (undefined) wasn't saved, and is never touched
 * when loading; null means "none", and loading removes it.
 */
export interface ProfileData {
    /** Main profiles: display name; server profiles: nickname. */
    name?: string | null;
    /** Discord's id for the avatar when it was saved (null = default avatar / no server avatar). */
    avatarHash?: string | null;
    bannerHash?: string | null;
    pronouns?: string;
    bio?: string;
    /** Profile theme: the two Nitro profile colours. */
    themeColors?: number[] | null;
    /** Profile theme without Nitro: the banner colour. Main profiles only. */
    accentColor?: number | null;
    avatarDecoration?: Decoration | null;
    nameplate?: Nameplate | null;
    nameStyle?: NameStyle | null;
    /** The profile effect, and anything else of its kind. */
    collectibles?: Collectible[];
    /** Main profiles only: whose server tag shows next to your name. */
    primaryGuildId?: string | null;
    customStatus?: CustomStatus | null;
    presence?: Presence;
}

export interface SavedProfile extends ProfileData {
    id: string;
    kind: "main" | "server";
    label: string;
    userId: string;
    guildId?: string;
    guildName?: string;
    savedAt: number;
    /** False if the picture couldn't be downloaded when it was saved. */
    hasAvatarImage: boolean;
    hasBannerImage?: boolean;
    /**
     * Every id Discord has given these same pictures. Uploading a picture gives it a new id, so
     * without this each load would upload it again, and Discord limits how often you can.
     */
    avatarHashes?: string[];
    bannerHashes?: string[];
}

export type PartId =
    | "name" | "avatar" | "banner" | "decoration" | "nameplate" | "nameStyle"
    | "bio" | "pronouns" | "colors" | "effect" | "tag" | "customStatus" | "presence";

export const PARTS: { id: PartId; label: string; serverLabel?: string; mainOnly?: boolean; }[] = [
    { id: "name", label: "Display name", serverLabel: "Nickname" },
    { id: "avatar", label: "Avatar" },
    { id: "banner", label: "Banner" },
    { id: "bio", label: "Bio" },
    { id: "pronouns", label: "Pronouns" },
    { id: "colors", label: "Profile colours" },
    { id: "decoration", label: "Avatar decoration" },
    { id: "effect", label: "Profile effect" },
    { id: "nameplate", label: "Nameplate" },
    { id: "nameStyle", label: "Name style" },
    { id: "tag", label: "Server tag", mainOnly: true },
    { id: "customStatus", label: "Custom status", mainOnly: true },
    { id: "presence", label: "Online status", mainOnly: true },
];

export const partLabel = (id: PartId, kind: "main" | "server") => {
    const part = PARTS.find(p => p.id === id)!;
    return kind === "server" ? part.serverLabel ?? part.label : part.label;
};

const FIELDS: Record<PartId, (keyof ProfileData)[]> = {
    name: ["name"], avatar: ["avatarHash"], banner: ["bannerHash"], bio: ["bio"], pronouns: ["pronouns"],
    colors: ["themeColors", "accentColor"], decoration: ["avatarDecoration"], effect: ["collectibles"],
    nameplate: ["nameplate"], nameStyle: ["nameStyle"], tag: ["primaryGuildId"], customStatus: ["customStatus"], presence: ["presence"],
};

/** The parts this profile has something saved for. */
export function partsIn(p: ProfileData, kind: "main" | "server"): PartId[] {
    return PARTS.filter(part => !(kind === "server" && part.mainOnly) && FIELDS[part.id].some(f => p[f] !== undefined)).map(p => p.id);
}

const text = (s: string | null | undefined) => (s ?? "").trim();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const skus = (list: Collectible[] | undefined) => (list ?? []).map(c => c.skuId).sort();
const sameStatus = (a: CustomStatus | null, b: CustomStatus | null | undefined) =>
    (a?.text ?? "") === (b?.text ?? "") && (a?.emojiName ?? "") === (b?.emojiName ?? "") && (a?.emojiId || "0") === (b?.emojiId || "0");

const samePicture = (saved: string | null, known: string[] | undefined, current: string | null | undefined) =>
    current !== undefined && (saved === current || (!!saved && !!current && !!known?.includes(current)));

/** The saved parts that are different from your profile now. */
export function differing(saved: SavedProfile, current: ProfileData, only?: PartId[]): PartId[] {
    return partsIn(saved, saved.kind).filter(id => {
        if (only && !only.includes(id)) return false;
        switch (id) {
            case "name": return text(saved.name) !== text(current.name);
            case "bio": return text(saved.bio) !== text(current.bio);
            case "pronouns": return text(saved.pronouns) !== text(current.pronouns);
            case "avatar": return !samePicture(saved.avatarHash!, saved.avatarHashes, current.avatarHash);
            case "banner": return !samePicture(saved.bannerHash!, saved.bannerHashes, current.bannerHash);
            case "colors": return (saved.themeColors !== undefined && !same(saved.themeColors, current.themeColors))
                || (saved.kind === "main" && saved.accentColor !== undefined && !same(saved.accentColor, current.accentColor));
            case "decoration": return (saved.avatarDecoration?.skuId ?? null) !== (current.avatarDecoration?.skuId ?? null);
            case "nameplate": return (saved.nameplate?.skuId ?? null) !== (current.nameplate?.skuId ?? null);
            case "nameStyle": return !same(saved.nameStyle, current.nameStyle);
            case "effect": return current.collectibles === undefined ? saved.collectibles!.length > 0 : !same(skus(saved.collectibles), skus(current.collectibles));
            case "tag": return (saved.primaryGuildId ?? null) !== (current.primaryGuildId ?? null);
            case "customStatus": return !sameStatus(saved.customStatus ?? null, current.customStatus);
            case "presence": return saved.presence !== current.presence;
        }
    });
}

export interface Change { part: PartId; body: Record<string, unknown>; }
/** What goes to the account/member endpoint, and what goes to the profile endpoint. */
export interface Plan { identity: Change[]; profile: Change[]; }

/** Builds the requests for these parts. Pictures are data URIs (undefined if there's none to send). */
export function planRequests(saved: SavedProfile, parts: PartId[], pictures: { avatar?: string; banner?: string; }): Plan {
    const server = saved.kind === "server";
    const plan: Plan = { identity: [], profile: [] };
    for (const part of parts) {
        switch (part) {
            case "name":
                plan.identity.push({ part, body: { [server ? "nick" : "global_name"]: text(saved.name) || null } });
                break;
            case "avatar":
                if (!saved.avatarHash) plan.identity.push({ part, body: { avatar: null } });
                else if (pictures.avatar) plan.identity.push({ part, body: { avatar: pictures.avatar } });
                break;
            case "decoration":
                plan.identity.push({ part, body: { avatar_decoration_sku_id: saved.avatarDecoration?.skuId ?? null } });
                break;
            case "nameplate": {
                const sku = saved.nameplate?.skuId;
                plan.identity.push({ part, body: server ? { collectibles: { nameplate: sku ? { sku_id: sku } : null } } : { nameplate_sku_id: sku ?? null } });
                break;
            }
            case "nameStyle":
                plan.identity.push({
                    part, body: {
                        display_name_font_id: saved.nameStyle?.fontId ?? null,
                        display_name_effect_id: saved.nameStyle?.effectId ?? null,
                        display_name_colors: saved.nameStyle?.colors ?? null,
                    }
                });
                break;
            case "bio":
                plan.profile.push({ part, body: { bio: saved.bio ?? "" } });
                break;
            case "pronouns":
                plan.profile.push({ part, body: { pronouns: saved.pronouns ?? "" } });
                break;
            case "colors":
                plan.profile.push({
                    part, body: {
                        ...(saved.themeColors !== undefined ? { theme_colors: saved.themeColors } : {}),
                        ...(!server && saved.accentColor !== undefined ? { accent_color: saved.accentColor } : {}),
                    }
                });
                break;
            case "banner":
                if (!saved.bannerHash) plan.profile.push({ part, body: { banner: null } });
                else if (pictures.banner) plan.profile.push({ part, body: { banner: pictures.banner } });
                break;
            case "effect":
                plan.profile.push({ part, body: { collectibles_sku_ids: (saved.collectibles ?? []).map(c => c.skuId) } });
                break;
        }
    }
    return plan;
}

/** Only these parts of a profile, for the safety copy taken before a load. */
export function pickParts(data: ProfileData, parts: PartId[]): ProfileData {
    const out: Record<string, unknown> = {};
    for (const part of parts) for (const field of FIELDS[part]) if (data[field] !== undefined) out[field] = data[field];
    return out as ProfileData;
}
