/**
 * Saved profiles: a list in pyoncord/deltacord-profiles/profiles.json, and each profile's
 * pictures (as data URIs, ready to upload again) in their own files next to it. The last few
 * safety copies, taken before each load, are kept the same way in history.json.
 */
import { fileExists, readFile, removeFile, writeFile } from "@lib/api/native/fs";

import type { SavedProfile } from "./plan";

export type { ProfileData, SavedProfile } from "./plan";

export const PROFILES_DIR = "deltacord-profiles";
const LIST_FILE = `${PROFILES_DIR}/profiles.json`;
const HISTORY_FILE = `${PROFILES_DIR}/history.json`;
const MAX_HISTORY = 5;

export type Picture = "avatar" | "banner";
const pictureFile = (id: string, which: Picture) => `${PROFILES_DIR}/${which}s/${id}.txt`;

/** A safety copy of what a load replaced (only the parts it changed). */
export interface HistoryEntry { id: string; at: number; replacedBy: string; profile: SavedProfile; }

const listeners = new Set<() => void>();
export function onProfilesChanged(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}
const changed = () => listeners.forEach(l => {
    try {
        l();
    } catch { }
});

/** One list kept in a file, with the version before it as a spare in case a write is cut short. */
function listFile<T>(path: string, key: string) {
    let cache: T[] | undefined;
    let queue: Promise<unknown> = Promise.resolve();
    const read = async (from: string): Promise<T[] | undefined> => {
        if (!await fileExists(from)) return undefined;
        const list = JSON.parse(await readFile(from))?.[key];
        if (!Array.isArray(list)) throw new Error("not a list");
        return list;
    };
    const load = async (): Promise<T[]> => {
        if (cache) return cache;
        try {
            return (cache = await read(path) ?? []);
        } catch (e) {
            console.error(`[Profiles] Couldn't read ${path}`, e);
            // Don't let the next save wipe a damaged list; keep a copy, and use the spare.
            try {
                await writeFile(`${path}.damaged`, await readFile(path));
            } catch { }
            try {
                return (cache = await read(`${path}.bak`) ?? []);
            } catch { }
        }
        return (cache = []);
    };
    return {
        load,
        forget: () => void (cache = undefined),
        /** Changes run one after another, so two at once can't undo each other. */
        update(change: (list: T[]) => T[]): Promise<void> {
            const run = queue.then(async () => {
                const before = await load();
                const after = change([...before]);
                if (before.length) await writeFile(`${path}.bak`, JSON.stringify({ version: 1, [key]: before })).catch(() => { });
                await writeFile(path, JSON.stringify({ version: 1, [key]: after }));
                cache = after;
                changed();
            });
            queue = run.catch(() => { });
            return run;
        },
    };
}

const saved = listFile<SavedProfile>(LIST_FILE, "profiles");
const history = listFile<HistoryEntry>(HISTORY_FILE, "history");

export const listProfiles = () => saved.load();
export const listHistory = () => history.load();

export const newProfileId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export async function readPicture(id: string, which: Picture): Promise<string | null> {
    try {
        if (await fileExists(pictureFile(id, which))) return await readFile(pictureFile(id, which));
    } catch { }
    return null;
}

export type Pictures = Partial<Record<Picture, string | null>>;

async function writePictures(id: string, pictures: Pictures) {
    for (const which of ["avatar", "banner"] as const) {
        const data = pictures[which];
        if (data) await writeFile(pictureFile(id, which), data);
        else await removeFile(pictureFile(id, which)).catch(() => { });
    }
}

const removePictures = (id: string) => writePictures(id, {});

/** Adds the profile, or replaces the one with the same id (keeping its place in the list). */
export async function putProfile(profile: SavedProfile, pictures: Pictures) {
    await writePictures(profile.id, pictures);
    await saved.update(list => {
        const i = list.findIndex(p => p.id === profile.id);
        if (i >= 0) list[i] = profile;
        else list.push(profile);
        return list;
    });
}

const edit = (id: string, change: Partial<SavedProfile>) => saved.update(list => list.map(p => p.id === id ? { ...p, ...change } : p));
export const renameProfile = (id: string, label: string) => edit(id, { label });

export async function deleteProfile(id: string) {
    await saved.update(list => list.filter(p => p.id !== id));
    await removePictures(id);
}

export async function duplicateProfile(profile: SavedProfile, label: string) {
    const id = newProfileId();
    await writePictures(id, { avatar: await readPicture(profile.id, "avatar"), banner: await readPicture(profile.id, "banner") });
    await saved.update(list => {
        list.splice(list.findIndex(p => p.id === profile.id) + 1, 0, { ...profile, id, label });
        return list;
    });
}

/** Moves a profile up (-1) or down (1) among its own kind. */
export const moveProfile = (id: string, by: -1 | 1) => saved.update(list => {
    const i = list.findIndex(p => p.id === id);
    if (i < 0) return list;
    let j = i + by;
    while (list[j] && list[j].kind !== list[i].kind) j += by;
    if (list[j]) [list[i], list[j]] = [list[j], list[i]];
    return list;
});

/** Discord gave an uploaded picture a new id: every saved copy of that picture learns it. */
export async function learnPictureId(profile: SavedProfile, which: Picture, hash: string) {
    const known = which === "avatar" ? "avatarHashes" : "bannerHashes", current = which === "avatar" ? "avatarHash" : "bannerHash";
    const learn = (p: SavedProfile): SavedProfile => {
        const isSame = p.id === profile.id || (!!p[current] && p[current] === profile[current]);
        if (!isSame || p[known]?.includes(hash)) return p;
        return { ...p, [known]: [...new Set([...(p[known] ?? []), p[current], hash].filter((h): h is string => !!h))].slice(-20) };
    };
    await saved.update(list => list.map(learn));
    if ((await listHistory()).length) await history.update(list => list.map(h => ({ ...h, profile: learn(h.profile) })));
}

/** A saved copy of the picture with this Discord id, if there is one (saves downloading it again). */
export async function findPicture(which: Picture, hash: string): Promise<string | null> {
    const all = [...await listProfiles(), ...(await listHistory()).map(h => h.profile)];
    for (const p of all) {
        const match = which === "avatar"
            ? p.hasAvatarImage && (p.avatarHash === hash || p.avatarHashes?.includes(hash))
            : p.hasBannerImage && (p.bannerHash === hash || p.bannerHashes?.includes(hash));
        if (!match) continue;
        const data = await readPicture(p.id, which);
        if (data) return data;
    }
    return null;
}

// ------------------------------------------------------------ safety copies

export async function addHistory(entry: HistoryEntry, pictures: Pictures) {
    await writePictures(entry.profile.id, pictures);
    let dropped: HistoryEntry[] = [];
    await history.update(list => {
        const all = [entry, ...list];
        dropped = all.slice(MAX_HISTORY);
        return all.slice(0, MAX_HISTORY);
    });
    for (const old of dropped) await removePictures(old.profile.id);
}

export async function dropHistory(id: string) {
    const entry = (await listHistory()).find(h => h.id === id);
    await history.update(list => list.filter(h => h.id !== id));
    if (entry) await removePictures(entry.profile.id);
}

// ------------------------------------------------------------------ backups

/** Paths (relative to the documents folder) to include in backups. */
export async function backupPaths(): Promise<string[]> {
    const profiles = await listProfiles();
    return [
        `pyoncord/${LIST_FILE}`,
        ...profiles.filter(p => p.hasAvatarImage).map(p => `pyoncord/${pictureFile(p.id, "avatar")}`),
        ...profiles.filter(p => p.hasBannerImage).map(p => `pyoncord/${pictureFile(p.id, "banner")}`),
    ];
}

/** After a backup is restored. */
export function forgetCachedProfiles() {
    saved.forget();
    history.forget();
}
