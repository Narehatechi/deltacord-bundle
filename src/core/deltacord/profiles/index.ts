import { SHARE_LIMIT } from "@core/deltacord/backup";
import { playSaveSound } from "@core/deltacord/extras";
import { callNative } from "@lib/api/native/bridge";
import { removeFile, writeFile } from "@lib/api/native/fs";
import { NativeFileModule } from "@lib/api/native/modules";
import { UserStore } from "@metro/common/stores";
import { findByStoreNameLazy } from "@metro/wrappers";
import { Share } from "react-native";

import { getPicture, readCurrent, toDataUri } from "./discord";
import { parseProfiles, ProfilesFile, toPc } from "./exchange";
import type { SavedProfile } from "./plan";
import { newProfileId, Pictures, PROFILES_DIR, putProfile, readPicture } from "./storage";

const GuildStore = findByStoreNameLazy("GuildStore");

export const guildName = (guildId: string): string | undefined => GuildStore.getGuild?.(guildId)?.name;

/**
 * Saves your profile as it is right now, as a new profile or over an existing one.
 * Returns the profile and, if a picture couldn't be downloaded, a warning.
 */
export async function saveCurrentProfile(options: {
    kind: "main" | "server";
    guildId?: string;
    label: string;
    replaceId?: string;
}): Promise<{ profile: SavedProfile; warning?: string; }> {
    const user = UserStore.getCurrentUser?.();
    if (!user?.id) throw new Error("Not logged in yet");
    const guildId = options.kind === "server" ? options.guildId : undefined;
    if (options.kind === "server" && !guildId) throw new Error("Pick a server first");

    const data = await readCurrent(guildId);

    const pictures: Pictures = {};
    const problems: string[] = [];
    for (const which of ["avatar", "banner"] as const) {
        const hash = which === "avatar" ? data.avatarHash : data.bannerHash;
        if (!hash) continue;
        try {
            pictures[which] = await getPicture(which, hash, guildId);
        } catch (e: any) {
            problems.push(`The ${which} couldn't be downloaded (${e?.message ?? e}), so loading this profile won't change your ${which}.`);
        }
    }

    const profile: SavedProfile = {
        ...data,
        id: options.replaceId ?? newProfileId(),
        kind: options.kind,
        label: options.label,
        userId: user.id,
        guildId,
        guildName: guildId ? guildName(guildId) ?? "Unknown server" : undefined,
        savedAt: Date.now(),
        hasAvatarImage: !!pictures.avatar,
        hasBannerImage: !!pictures.banner,
    };
    await putProfile(profile, pictures);
    playSaveSound({ always: true });
    return { profile, warning: problems.join("\n") || undefined };
}

// ------------------------------------------------------------ moving profiles

const missing = (e: any) => /not registered|isn't available|not available/i.test(String(e?.message ?? e));

/** Saves profiles as a file you pick the place for. False if you backed out. */
export async function exportProfiles(profiles: SavedProfile[]): Promise<boolean> {
    const file: ProfilesFile = { format: "deltacord-profiles", version: 1, exportedAt: Date.now(), profiles: [] };
    for (const p of profiles) file.profiles.push(toPc(p, { avatar: await readPicture(p.id, "avatar"), banner: await readPicture(p.id, "banner") }));
    const text = JSON.stringify(file);
    const name = `${profiles.length === 1 ? profiles[0].label.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 40) || "profile" : "deltacord-profiles"}.deltaprofiles`;

    const temp = `${PROFILES_DIR}/export.tmp`;
    await writeFile(temp, text);
    try {
        const path = `${NativeFileModule.getConstants().DocumentsDirPath}/pyoncord/${temp}`;
        return !!await callNative("deltacord.files.save", path, name, "application/octet-stream");
    } catch (e: any) {
        if (!missing(e)) throw new Error(String(e?.message ?? e).split("\n")[0]);
        // An older module can't save files; sharing the text works for small ones.
        if (text.length > SHARE_LIMIT) throw new Error("Update the Deltacord module in Deltacord Manager to export profiles with big pictures");
        const result = await Share.share({ title: name, message: text });
        return result?.action !== "dismissedAction";
    } finally {
        await removeFile(temp).catch(() => { });
    }
}

/** Adds every profile in a file's text as a new one. Returns how many, and what went wrong with pictures. */
export async function importProfiles(text: string): Promise<{ count: number; problems: string[]; }> {
    const problems: string[] = [];
    const found = parseProfiles(text, newProfileId);
    for (const { profile, pictures } of found) {
        const ready: Pictures = {};
        for (const which of ["avatar", "banner"] as const) {
            const from = pictures[which];
            if (!from) continue;
            try {
                ready[which] = from.startsWith("data:") ? from : (await toDataUri(from)).data;
            } catch {
                problems.push(`The ${which} for "${profile.label}" couldn't be downloaded.`);
            }
        }
        profile.hasAvatarImage = !!ready.avatar;
        profile.hasBannerImage = !!ready.banner;
        await putProfile(profile, ready);
    }
    return { count: found.length, problems };
}

/** Opens Android's file picker for a profiles file. Null if you backed out. */
export async function pickProfilesFile(): Promise<string | null> {
    let picked: any;
    try {
        picked = await callNative("deltacord.files.pick", "*/*", `pyoncord/${PROFILES_DIR}/import`, 100);
    } catch (e: any) {
        throw new Error(missing(e) ? "Update the Deltacord module in Deltacord Manager to import files" : String(e?.message ?? e).split("\n")[0]);
    }
    if (!picked?.path) return null;
    try {
        return await NativeFileModule.readFile(picked.path, "utf8");
    } finally {
        removeFile(`${PROFILES_DIR}/import/${String(picked.path).split("/").pop()}`).catch(() => { });
    }
}
