/**
 * Reads your Discord profile, and puts a saved one on, through the same endpoints Discord's own
 * profile editor uses (see plan.ts), plus Discord's settings for your status.
 */
import { download, sniffType, toBase64 } from "@core/deltacord/bytes";
import { FluxDispatcher } from "@metro/common";
import { UserStore } from "@metro/common/stores";
import { findByProps, findByStoreNameLazy } from "@metro/wrappers";

import { Change, Collectible, CustomStatus, differing, NameStyle, PartId, partLabel, pickParts, planRequests, Presence, PROFILE_EFFECT, ProfileData, SavedProfile } from "./plan";
import { addHistory, dropHistory, findPicture, learnPictureId, newProfileId, Picture, Pictures, readPicture } from "./storage";

const GuildMemberStore = findByStoreNameLazy("GuildMemberStore");
const UserProfileStore = findByStoreNameLazy("UserProfileStore");

let http: any;
function HTTP() {
    http ??= findByProps("HTTP", "getAPIBaseURL")?.HTTP ?? findByProps("getAPIBaseURL", "patch");
    if (!http?.patch) throw new Error("Couldn't find Discord's network client");
    return http;
}

/** A readable reason from whatever Discord's client rejected with. */
export function describeError(error: any): string {
    if (error?.status === 429) return "Discord says to slow down; try again in a few minutes";
    // Field errors look like { bio: ["Too long"] } or { errors: { bio: { _errors: [{ message }] } } }.
    const find = (v: any): string | undefined => {
        if (!v || typeof v !== "object") return undefined;
        if (Array.isArray(v) && typeof v[0] === "string") return v[0];
        if (Array.isArray(v._errors) && v._errors[0]?.message) return String(v._errors[0].message);
        for (const inner of Object.values(v)) {
            const found = find(inner);
            if (found) return found;
        }
        return undefined;
    };
    const body = error?.body;
    const found = find(body?.errors ?? body);
    if (found) return found;
    if (typeof body?.message === "string") return body.message;
    if (typeof error?.message === "string") return error.message;
    if (error?.status) return `Discord said no (${error.status})`;
    return String(error ?? "Unknown error");
}

async function request(method: "get" | "patch" | "put", url: string, options: { body?: any; query?: any; } = {}) {
    try {
        const response = await HTTP()[method]({ url, ...options, oldFormErrors: true });
        if (response && response.ok === false) throw response;
        return response?.body;
    } catch (e) {
        throw Object.assign(new Error(describeError(e)), { status: (e as any)?.status });
    }
}

function dispatch(action: any) {
    try {
        FluxDispatcher.dispatch(action);
    } catch { }
}

const me = () => {
    const user = UserStore.getCurrentUser?.();
    if (!user?.id) throw new Error("Not logged in yet");
    return user;
};

// ------------------------------------------------------------------ reading

/** Discord's own status settings (synced to your account). */
function statusSettings(): { status?: any; custom?: any; } {
    try {
        const m = findByProps("CustomStatusSetting", "StatusSetting");
        return { status: m?.StatusSetting, custom: m?.CustomStatusSetting };
    } catch {
        return {};
    }
}

function readStatus(): Pick<ProfileData, "customStatus" | "presence"> {
    const out: Pick<ProfileData, "customStatus" | "presence"> = {};
    const settings = statusSettings();
    try {
        const presence = settings.status?.getSetting?.();
        if (["online", "idle", "dnd", "invisible"].includes(presence)) out.presence = presence as Presence;
    } catch { }
    try {
        if (settings.custom?.getSetting) {
            const c = settings.custom.getSetting();
            const expires = Number(c?.expiresAtMs ?? 0);
            const over = expires > 0 && expires < Date.now();
            out.customStatus = c && !over && (c.text || c.emojiName || (c.emojiId && String(c.emojiId) !== "0"))
                ? { text: c.text ?? "", emojiId: String(c.emojiId ?? "0"), emojiName: c.emojiName ?? "", expiresAtMs: String(c.expiresAtMs ?? "0") }
                : null;
        }
    } catch { }
    return out;
}

/** The first of these that's there at all (null counts: it means "none"). */
const first = (...values: any[]) => values.find(v => v !== undefined);

// Discord's answers spell things one way (sku_id), its loaded data another (skuId).
const decorationFrom = (d: any): ProfileData["avatarDecoration"] =>
    d === undefined ? undefined : d?.asset ? { asset: d.asset, skuId: String(d.sku_id ?? d.skuId ?? "") } : null;
const nameplateFrom = (c: any): ProfileData["nameplate"] => {
    if (c === undefined) return undefined;
    const n = c?.nameplate;
    const skuId = n?.sku_id ?? n?.skuId;
    return skuId ? { skuId: String(skuId), asset: n.asset, label: n.label, palette: typeof n.palette === "string" ? n.palette : undefined } : null;
};
const styleFrom = (s: any): NameStyle | null | undefined => {
    if (s === undefined) return undefined;
    const fontId = s?.font_id ?? s?.fontId, effectId = s?.effect_id ?? s?.effectId;
    return typeof fontId === "number" && typeof effectId === "number" ? { fontId, effectId, colors: [...(s.colors ?? [])] } : null;
};
function collectiblesFrom(...profiles: any[]): Collectible[] | undefined {
    for (const p of profiles) {
        if (Array.isArray(p?.collectibles)) {
            return p.collectibles
                .map((c: any) => ({ skuId: String(c?.sku_id ?? c?.skuId ?? ""), type: Number(c?.type ?? PROFILE_EFFECT) }))
                .filter((c: Collectible) => c.skuId);
        }
    }
    const effect = first(...profiles.map(p => p?.profile_effect), ...profiles.map(p => p?.profileEffect));
    if (effect === undefined) return undefined;
    const skuId = effect?.sku_id ?? effect?.skuId;
    return skuId ? [{ skuId: String(skuId), type: PROFILE_EFFECT }] : effect === null ? [] : undefined;
}

/** Your profile as it is right now: everywhere (no guildId) or in one server. */
export async function readCurrent(guildId?: string): Promise<ProfileData> {
    const user = me();
    let body: any;
    try {
        body = await request("get", `/users/${user.id}/profile`, {
            query: { with_mutual_guilds: false, with_mutual_friends: false, with_mutual_friends_count: false, ...guildId ? { guild_id: guildId } : {} },
        });
    } catch (e) {
        console.warn("[Profiles] Profile fetch failed, using what Discord has loaded", e);
    }

    if (!guildId) {
        const fetched = body?.user ?? {};
        const profile = body?.user_profile ?? {};
        const store = UserProfileStore.getUserProfile?.(user.id);
        const guild = first(fetched.primary_guild, user.primaryGuild);
        const tagOn = guild?.identity_enabled ?? guild?.identityEnabled;
        return {
            name: first(fetched.global_name, user.globalName, null),
            avatarHash: first(fetched.avatar, user.avatar, null),
            bannerHash: first(profile.banner, fetched.banner, store?.banner, user.banner),
            pronouns: first(profile.pronouns, store?.pronouns) ?? "",
            bio: first(profile.bio, fetched.bio, store?.bio, user.bio) ?? "",
            themeColors: first(profile.theme_colors, store?.themeColors) ?? null,
            accentColor: first(profile.accent_color, fetched.accent_color, store?.accentColor) ?? null,
            avatarDecoration: decorationFrom(first(fetched.avatar_decoration_data, user.avatarDecorationData)),
            nameplate: nameplateFrom(first(fetched.collectibles, user.collectibles)),
            nameStyle: styleFrom(first(fetched.display_name_styles, user.displayNameStyles)),
            collectibles: collectiblesFrom(profile, store),
            primaryGuildId: guild === undefined ? undefined : (tagOn === false ? null : guild?.identity_guild_id ?? guild?.identityGuildId ?? null),
            ...readStatus(),
        };
    }

    const stored = GuildMemberStore.getMember?.(guildId, user.id);
    const member = body?.guild_member ?? {};
    const profile = body?.guild_member_profile ?? {};
    const store = UserProfileStore.getGuildMemberProfile?.(user.id, guildId);
    return {
        name: first(member.nick, stored?.nick, null),
        avatarHash: first(member.avatar, stored?.avatar, null),
        bannerHash: first(profile.banner, member.banner, store?.banner),
        pronouns: first(profile.pronouns, store?.pronouns) ?? "",
        bio: first(profile.bio, store?.bio) ?? "",
        themeColors: first(profile.theme_colors, store?.themeColors) ?? null,
        avatarDecoration: decorationFrom(first(member.avatar_decoration_data, stored?.avatarDecoration)),
        nameplate: nameplateFrom(first(member.collectibles, stored?.collectibles)),
        nameStyle: styleFrom(first(member.display_name_styles, stored?.displayNameStyles)),
        collectibles: collectiblesFrom(profile, store),
    };
}

export function pictureUrl(which: Picture, userId: string, hash: string | null | undefined, guildId?: string, size = 1024): string | null {
    if (!hash || hash.startsWith("file-")) return null;
    const ext = hash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/${guildId ? `guilds/${guildId}/users/${userId}/${which}s` : `${which}s/${userId}`}/${hash}.${ext}?size=${size}`;
}

/** The most Discord takes for a picture. */
const UPLOAD_LIMIT = 10 * 1024 * 1024;

export async function toDataUri(url: string): Promise<{ data: string; bytes: number; }> {
    const bytes = await download(url);
    const type = sniffType(bytes, "");
    if (!type.startsWith("image/")) throw new Error("that isn't a picture");
    return { data: `data:${type};base64,${toBase64(bytes)}`, bytes: bytes.length };
}

/** A picture on your profile as a data URI, the form Discord takes: a saved copy if there is one, or downloaded. */
export async function getPicture(which: Picture, hash: string, guildId?: string): Promise<string> {
    const copy = await findPicture(which, hash);
    if (copy) return copy;
    for (const size of [1024, 512, 256]) {
        const picture = await toDataUri(pictureUrl(which, me().id, hash, guildId, size)!);
        if (picture.bytes <= UPLOAD_LIMIT) return picture.data;
    }
    throw new Error("it's too big");
}

// ------------------------------------------------------------------ applying

export interface ApplyResult {
    changed: PartId[];
    failed: { part: PartId; why: string; }[];
    /** Anything else worth knowing. */
    notes: string[];
    /** The safety copy of what was there before (for Undo), if anything changed. */
    undoId?: string;
}

/**
 * Sends one group of changes. If Discord refuses, each is tried on its own, so one part that
 * needs Nitro doesn't stop the rest. Returns Discord's answers put together.
 */
async function send(url: string, changes: Change[], result: ApplyResult): Promise<any> {
    if (!changes.length) return undefined;
    try {
        const body = await request("patch", url, { body: Object.assign({}, ...changes.map(c => c.body)) });
        result.changed.push(...changes.map(c => c.part));
        return body ?? {};
    } catch (e: any) {
        if (changes.length === 1 || e.status === 429) {
            for (const c of changes) result.failed.push({ part: c.part, why: e.message });
            return undefined;
        }
    }
    let answer: any;
    for (const [i, change] of changes.entries()) {
        try {
            answer = { ...answer, ...await request("patch", url, { body: change.body }) };
            result.changed.push(change.part);
        } catch (e: any) {
            result.failed.push({ part: change.part, why: e.message });
            // Told to slow down: asking again for the rest would only make it longer.
            if (e.status === 429) {
                for (const c of changes.slice(i + 1)) result.failed.push({ part: c.part, why: e.message });
                break;
            }
        }
    }
    return answer;
}

async function applyStatus(saved: SavedProfile, parts: PartId[], result: ApplyResult) {
    const settings = statusSettings();
    const attempt = async (part: PartId, work: () => unknown) => {
        if (!parts.includes(part)) return;
        try {
            await work();
            result.changed.push(part);
        } catch (e) {
            result.failed.push({ part, why: describeError(e) });
        }
    };
    await attempt("tag", () => request("put", "/users/@me/clan", {
        body: saved.primaryGuildId ? { identity_guild_id: saved.primaryGuildId, identity_enabled: true } : { identity_guild_id: null, identity_enabled: false },
    }));
    await attempt("customStatus", () => {
        if (!settings.custom?.updateSetting) throw new Error("Discord's status setting wasn't found");
        const c: CustomStatus | null | undefined = saved.customStatus;
        const expires = Number(c?.expiresAtMs ?? 0);
        return settings.custom.updateSetting(c ? {
            text: c.text,
            // One that has run out since would vanish straight away, so it stays until you change it.
            expiresAtMs: expires > Date.now() ? String(expires) : "0",
            emojiId: c.emojiId || "0",
            emojiName: c.emojiName,
            createdAtMs: String(Date.now()),
        } : undefined);
    });
    await attempt("presence", () => {
        if (!settings.status?.updateSetting) throw new Error("Discord's status setting wasn't found");
        return settings.status.updateSetting(saved.presence);
    });
}

/**
 * Puts a saved profile on: everything in it, or only some parts. Only what differs is sent.
 * Server profiles can go on any server (`guildId`; the one it was saved in otherwise).
 */
export async function applyProfile(saved: SavedProfile, options: { parts?: PartId[]; guildId?: string; history?: boolean; } = {}): Promise<ApplyResult> {
    const result: ApplyResult = { changed: [], failed: [], notes: [] };
    const user = me();
    if (saved.userId && saved.userId !== user.id) throw new Error("This profile was saved on a different account");
    const guildId = saved.kind === "server" ? options.guildId ?? saved.guildId : undefined;
    if (saved.kind === "server" && !guildId) throw new Error("This server profile has no server; pick one with \"Load on other servers\"");

    const current = await readCurrent(guildId);
    let parts = differing(saved, current, options.parts);

    // The pictures to put on.
    const pictures: Partial<Record<Picture, string>> = {};
    for (const which of ["avatar", "banner"] as const) {
        const hash = which === "avatar" ? saved.avatarHash : saved.bannerHash;
        if (!parts.includes(which) || !hash) continue;
        const data = await readPicture(saved.id, which);
        if (data) pictures[which] = data;
        else {
            parts = parts.filter(p => p !== which);
            result.failed.push({ part: which, why: "the picture wasn't saved with this profile" });
        }
    }
    if (!parts.length) return result;

    // A safety copy of what's about to change, before anything does.
    if (options.history !== false) {
        const before: Pictures = {};
        for (const which of ["avatar", "banner"] as const) {
            const hash = which === "avatar" ? current.avatarHash : current.bannerHash;
            if (!parts.includes(which) || !hash) continue;
            try {
                before[which] = await getPicture(which, hash, guildId);
            } catch (e: any) {
                result.notes.push(`Your old ${which} couldn't be kept for Undo (${e?.message ?? e}).`);
            }
        }
        const id = newProfileId();
        await addHistory({
            id,
            at: Date.now(),
            replacedBy: saved.label,
            profile: {
                ...pickParts(current, parts),
                id: newProfileId(),
                kind: saved.kind,
                label: `Before "${saved.label}"`,
                userId: user.id,
                guildId,
                guildName: guildId ? require("./index").guildName(guildId) ?? saved.guildName : undefined,
                savedAt: Date.now(),
                hasAvatarImage: !!before.avatar,
                hasBannerImage: !!before.banner,
            },
        }, before);
        result.undoId = id;
    }

    const plan = planRequests(saved, parts, pictures);
    const identity = await send(guildId ? `/guilds/${guildId}/members/@me` : "/users/@me", plan.identity, result);
    if (!guildId && identity?.id) dispatch({ type: "CURRENT_USER_UPDATE", user: identity });
    const profile = await send(guildId ? `/guilds/${guildId}/profile/@me` : "/users/@me/profile", plan.profile, result);
    if (!guildId) await applyStatus(saved, parts, result);

    // Discord gave the uploaded pictures new ids; knowing them saves uploading them again next time.
    try {
        if (pictures.avatar && result.changed.includes("avatar") && typeof identity?.avatar === "string") await learnPictureId(saved, "avatar", identity.avatar);
        if (pictures.banner && result.changed.includes("banner")) {
            const hash = typeof profile?.banner === "string" ? profile.banner : (await readCurrent(guildId)).bannerHash;
            if (hash && hash !== current.bannerHash) await learnPictureId(saved, "banner", hash);
        }
    } catch (e) {
        console.warn("[Profiles] Couldn't note the new picture ids", e);
    }

    // Fetch the profile again with Discord's own code, so the change shows everywhere at once
    // (no reload). The main profile too: server profiles show on top of it.
    if (result.changed.length) {
        const { refreshProfile } = require("@core/deltacord/refresh");
        await refreshProfile(user.id, guildId);
        if (guildId) await refreshProfile(user.id);
    } else if (result.undoId) {
        // Nothing changed after all, so there's nothing to undo.
        await dropHistory(result.undoId);
        result.undoId = undefined;
    }
    return result;
}

export const partNames = (parts: PartId[], kind: "main" | "server") => parts.map(p => partLabel(p, kind).toLowerCase()).join(", ");
