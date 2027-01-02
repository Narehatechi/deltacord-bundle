/**
 * Keeps pictures (and, if you want, videos and files) so a deleted message still shows them.
 *
 * Discord removes a deleted message's attachments from its servers, so they have to be saved
 * while they still exist: as messages arrive, their attachments are downloaded one at a time
 * into pyoncord/deltalogger-media/. When a message is deleted, its kept copy points at the saved
 * files instead. Pictures of messages that weren't deleted are cleared after a few days, and
 * the oldest go first once the storage limit is reached. Everything here has a setting:
 * where to keep from, what kinds, the biggest file, the total space and how long.
 */
import { removeFile, writeFile } from "@lib/api/native/fs";
import { NativeFileModule } from "@lib/api/native/modules";
import { findByStoreNameLazy } from "@metro/wrappers";

import { getSettings } from "./store";

const ChannelStore = findByStoreNameLazy("ChannelStore");
const SelectedChannelStore = findByStoreNameLazy("SelectedChannelStore");

const DIR = "deltalogger-media";
const INDEX = `${DIR}/index.json`;

/** Where pictures are kept from. */
export type PictureScope = "viewing" | "dms" | "everywhere";
export const PICTURE_SCOPES: { value: PictureScope; label: string; about: string; }[] = [
    { value: "viewing", label: "Chats I'm looking at", about: "The chat on screen and all DMs" },
    { value: "dms", label: "DMs only", about: "Direct messages and group chats" },
    { value: "everywhere", label: "Everywhere", about: "Every message that arrives (uses the most data)" },
];
export const PICTURE_SIZE_CHOICES = [2, 8, 25];
export const PICTURE_STORAGE_CHOICES = [100, 300, 1000];
export const PICTURE_DAYS_CHOICES = [1, 3, 7];

interface Kept { file: string; bytes: number; at: number; messageId: string; channelId: string; deleted?: boolean; type: string; }

const kept = new Map<string, Kept>();
const queue: { att: any; messageId: string; channelId: string; }[] = [];
let working = false;
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
export const mediaStats = { saved: 0, skipped: 0, failed: 0, bytes: 0, error: "" };

const docs = () => NativeFileModule.getConstants().DocumentsDirPath;
const fileUri = (file: string) => `file://${docs()}/pyoncord/${DIR}/${file}`;

function kindOf(att: any): "image" | "video" | "file" {
    const type = String(att?.content_type ?? "");
    const name = String(att?.filename ?? "").toLowerCase();
    if (type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/.test(name)) return "image";
    if (type.startsWith("video/") || /\.(mp4|webm|mov)$/.test(name)) return "video";
    return "file";
}

function wanted(att: any, channelId: string, guildId?: string): boolean {
    const s = getSettings();
    if (!s.keepPictures) return false;
    const kind = kindOf(att);
    if (kind === "video" && !s.keepVideos) return false;
    if (kind === "file" && !s.keepFiles) return false;
    const maxBytes = (s.pictureMaxMB || 8) * 1024 * 1024;
    if (typeof att?.size === "number" && att.size > maxBytes) {
        mediaStats.skipped++;
        return false;
    }
    const guild = guildId ?? ChannelStore.getChannel?.(channelId)?.guild_id;
    if (s.ignoredChannels?.includes(channelId) || (guild && s.ignoredGuilds?.includes(guild))) return false;
    switch (s.pictureScope ?? "viewing") {
        case "dms": return !guild;
        case "viewing": return !guild || channelId === SelectedChannelStore.getChannelId?.();
        default: return true;
    }
}

/** A message arrived: queue its attachments for keeping. */
export function onMessage(raw: any, guildId?: string) {
    if (!raw?.id || !Array.isArray(raw.attachments) || !raw.attachments.length) return;
    const channelId = raw.channel_id;
    if (getSettings().ignoredUsers?.includes(raw.author?.id)) return;
    for (const att of raw.attachments) {
        if (!att?.id || kept.has(att.id) || !(att.url || att.proxy_url)) continue;
        if (!wanted(att, channelId, guildId)) continue;
        if (queue.length > 200) break;
        queue.push({ att, messageId: raw.id, channelId });
    }
    if (!working) void work();
}

async function work() {
    working = true;
    try {
        while (queue.length) {
            const { att, messageId, channelId } = queue.shift()!;
            if (kept.has(att.id)) continue;
            try {
                const ext = (String(att.filename ?? "").match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? "bin").toLowerCase();
                const file = `${att.id}.${ext}`;
                const res = await fetch(att.url || att.proxy_url);
                if (!res.ok) throw new Error(`Discord said ${res.status}`);
                const buffer = await res.arrayBuffer();
                await NativeFileModule.writeFile("documents", `pyoncord/${DIR}/${file}`, Buffer.from(buffer).toString("base64"), "base64");
                kept.set(att.id, { file, bytes: buffer.byteLength, at: Date.now(), messageId, channelId, type: kindOf(att) });
                mediaStats.saved++;
                mediaStats.bytes += buffer.byteLength;
                schedule();
            } catch (e) {
                mediaStats.failed++;
                mediaStats.error = String((e as Error)?.message ?? e);
            }
            // A breath between downloads, so scrolling stays smooth.
            await new Promise(r => setTimeout(r, 150));
        }
    } finally {
        working = false;
    }
}

/** A message was deleted: its kept copy shows the saved files. Returns how many it had. */
export function localize(raw: any): number {
    if (!Array.isArray(raw?.attachments)) return 0;
    let n = 0;
    raw.attachments = raw.attachments.map((att: any) => {
        const k = att?.id ? kept.get(att.id) : undefined;
        if (!k) return att;
        k.deleted = true;
        n++;
        const uri = fileUri(k.file);
        return { ...att, url: uri, proxy_url: uri, deltaloggerKept: true };
    });
    if (n) schedule();
    return n;
}

/** Saved pictures of deleted messages, newest first, for the log browser. */
export function keptPictures(): { id: string; uri: string; messageId: string; channelId: string; at: number; type: string; }[] {
    return [...kept.entries()]
        .filter(([, k]) => k.deleted)
        .sort((a, b) => b[1].at - a[1].at)
        .map(([id, k]) => ({ id, uri: fileUri(k.file), messageId: k.messageId, channelId: k.channelId, at: k.at, type: k.type }));
}

export function storageUsed() {
    let bytes = 0, deleted = 0;
    for (const k of kept.values()) {
        bytes += k.bytes;
        if (k.deleted) deleted++;
    }
    return { bytes, files: kept.size, deleted };
}

/** Clears what's no longer needed: old pictures of messages that weren't deleted, then the oldest past the limit. */
function prune() {
    const s = getSettings();
    const cutoff = Date.now() - (s.pictureCacheDays || 3) * 86_400_000;
    const drop = (id: string) => {
        const k = kept.get(id);
        if (!k) return;
        kept.delete(id);
        removeFile(`${DIR}/${k.file}`).catch(() => { });
    };
    for (const [id, k] of kept) if (!k.deleted && k.at < cutoff) drop(id);
    const limit = (s.pictureStorageMB || 300) * 1024 * 1024;
    let used = storageUsed().bytes;
    if (used <= limit) return;
    // Pictures of messages that weren't deleted go first, then the oldest deleted ones.
    const order = [...kept.entries()].sort((a, b) => (Number(!!a[1].deleted) - Number(!!b[1].deleted)) || a[1].at - b[1].at);
    for (const [id, k] of order) {
        if (used <= limit) break;
        used -= k.bytes;
        drop(id);
    }
}

function schedule() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 3000);
}

async function save() {
    saveTimer = undefined;
    if (!loaded) return;
    prune();
    try {
        await writeFile(INDEX, JSON.stringify([...kept]));
    } catch (e) {
        mediaStats.error = String((e as Error)?.message ?? e);
    }
}

export async function loadMedia() {
    try {
        const full = `${docs()}/pyoncord/${INDEX}`;
        if (await NativeFileModule.fileExists(full)) {
            for (const [id, k] of JSON.parse(await NativeFileModule.readFile(full, "utf8"))) if (!kept.has(id)) kept.set(id, k);
        }
    } catch (e) {
        mediaStats.error = `Couldn't read the picture list: ${String((e as Error)?.message ?? e)}`;
    }
    loaded = true;
    schedule();
}

/** A message was forgotten: its saved pictures go too. */
export function forgetMedia(messageId: string) {
    let gone = false;
    for (const [id, k] of kept) {
        if (k.messageId !== messageId) continue;
        kept.delete(id);
        removeFile(`${DIR}/${k.file}`).catch(() => { });
        gone = true;
    }
    if (gone) schedule();
}

/** Every log was cleared: the pictures of deleted messages go too. */
export function forgetDeletedMedia() {
    for (const k of [...kept.values()]) if (k.deleted) forgetMedia(k.messageId);
}

/** Deletes every kept picture. */
export async function clearMedia() {
    for (const k of kept.values()) removeFile(`${DIR}/${k.file}`).catch(() => { });
    kept.clear();
    queue.length = 0;
    loaded = true;
    await save();
}
