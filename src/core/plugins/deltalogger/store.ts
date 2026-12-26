/**
 * Persistent storage for Deltalogger.
 *
 * Logs live in memory for fast lookups while rendering, and are written to
 * `pyoncord/deltacord-message-logs.json` (debounced) so they survive restarts.
 * Deleted messages keep a copy of the raw message, which is what lets them be
 * slipped back into the chat after Discord forgets them.
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import { fileExists, readFile, writeFile } from "@lib/api/native/fs";

const LOG_FILE = "deltacord-message-logs.json";
const FILE_VERSION = 1;

/** Oldest logs are dropped past this (Settings.maxLogs), so the file can't grow forever. */
export const MAX_LOGS = 5000;
export const MAX_LOGS_CHOICES = [1000, 5000, 20000];
export const KEEP_DAYS_CHOICES = [0, 7, 30, 90];
/** Edit history kept per message. */
export const MAX_EDITS = 25;

export interface Settings {
    logDeletes: boolean;
    logEdits: boolean;
    /** Keep logs across restarts, and show deleted messages again when a channel loads. */
    persist: boolean;
    ignoreSelf: boolean;
    ignoreBots: boolean;
    /** Only log direct messages and group DMs. */
    onlyDMs: boolean;
    /** Skip channels (and servers) you've muted. */
    ignoreMuted: boolean;
    ignoredUsers: string[];
    ignoredChannels: string[];
    ignoredGuilds: string[];
    /** Deleted messages turn red (otherwise they're only labelled). */
    redText: boolean;
    /** The label says when it was deleted ("deleted 3:04 PM"). */
    showDeleteTime: boolean;
    /** Show earlier versions of edited messages in the chat. */
    showEditsInChat: boolean;
    /** Tell me when someone pings me and deletes the message. */
    ghostPings: boolean;
    /** A small message whenever a message is deleted in the channel you're looking at. */
    toastDeletes: boolean;
    maxLogs: number;
    /** Forget logs older than this many days (0: never). */
    keepDays: number;
    /** The colour deleted messages get (a key of DELETED_COLORS). */
    deletedColor: string;
    /** In an edited message's earlier versions, the words that were changed stand out. */
    highlightChanges: boolean;
    /** The label says how long a deleted message lasted ("lasted 12s"). */
    showLifetime: boolean;
    /** Tell me when a lot of messages are deleted at once (a purge). */
    purgeAlerts: boolean;
    /** @everyone, @here and pings of a role you have count as ghost pings too. */
    ghostEveryone: boolean;
    /** Add Deltalogger rows to the menu you get by long-pressing a logged message. */
    menu: boolean;
    /** Which kinds of events are logged (see events.ts; unset means its default). */
    eventKinds?: Partial<Record<import("./events").EventKind, boolean>>;
    /** Which kinds of events also show a toast when they happen. */
    eventToasts?: Partial<Record<import("./events").EventKind, boolean>>;
    /** Voice events: calls you're in, or every voice channel. */
    voiceScope?: import("./events").VoiceScope;
    /** At most this many events are kept. */
    maxEvents: number;
    /** Keep pictures as they arrive, so deleted ones still show. */
    keepPictures: boolean;
    pictureScope?: import("./media").PictureScope;
    keepVideos: boolean;
    keepFiles: boolean;
    /** Biggest file kept, in MB. */
    pictureMaxMB: number;
    /** All kept pictures together, in MB. */
    pictureStorageMB: number;
    /** Pictures of messages that weren't deleted are cleared after this many days. */
    pictureCacheDays: number;
    /** How Deltalogger's pages look. */
    browserStyle?: import("./look").BrowserStyle;
}

/** Colours a deleted message can be shown in. */
export const DELETED_COLORS: Record<string, { label: string; hex: string; }> = {
    red: { label: "Red", hex: "#ED4245" },
    orange: { label: "Orange", hex: "#F0883E" },
    yellow: { label: "Yellow", hex: "#F5C400" },
    pink: { label: "Pink", hex: "#EB459E" },
    purple: { label: "Purple", hex: "#9B6DFF" },
    grey: { label: "Grey", hex: "#9A9AA6" },
};
export const deletedHex = (key?: string) => (DELETED_COLORS[key ?? "red"] ?? DELETED_COLORS.red).hex;

export const DEFAULT_SETTINGS: Settings = {
    logDeletes: true,
    logEdits: true,
    persist: true,
    ignoreSelf: false,
    ignoreBots: false,
    onlyDMs: false,
    ignoreMuted: false,
    ignoredUsers: [],
    ignoredChannels: [],
    ignoredGuilds: [],
    redText: true,
    showDeleteTime: true,
    showEditsInChat: true,
    ghostPings: true,
    toastDeletes: false,
    maxLogs: MAX_LOGS,
    keepDays: 0,
    deletedColor: "red",
    highlightChanges: true,
    showLifetime: true,
    purgeAlerts: true,
    ghostEveryone: false,
    menu: true,
    maxEvents: 5000,
    keepPictures: true,
    keepVideos: false,
    keepFiles: false,
    pictureMaxMB: 8,
    pictureStorageMB: 300,
    pictureCacheDays: 3,
};

export const settingsStore = wrapSync(createStorage<Partial<Settings>>(createMMKVBackend("DELTACORD_MESSAGE_LOGGER")));

export function getSettings(): Settings {
    return { ...DEFAULT_SETTINGS, ...(settingsStore ?? {}) } as Settings;
}

export interface Edit {
    /** The text before this edit replaced it. */
    content: string;
    at: number;
}

export interface Log {
    channelId: string;
    guildId?: string;
    deleted: boolean;
    deletedAt?: number;
    /** Raw (API-shaped) copy of the message, kept for deleted messages. */
    raw?: any;
    /** Previous versions, oldest first. */
    edits: Edit[];
    /** Last time this log changed, used for pruning. */
    touched: number;
    /** Who wrote it, for the browser (deleted messages also have it in raw). */
    author?: { id?: string; name?: string; };
    /** Latest known text, for edited messages that weren't deleted. */
    current?: string;
    /** It pinged you and was deleted. */
    ghostPing?: boolean;
    /** It went in a purge (many messages deleted at once). */
    bulk?: boolean;
}

interface LogFile {
    version: number;
    logs: Record<string, Log>;
}

export const logs = new Map<string, Log>();

// Deleted messages by channel, so putting them back into a chat doesn't walk every log each
// time a page of messages loads. Rebuilt lazily after anything that could change it.
let indexStale = true;
const deletedByChannel = new Map<string, string[]>();
export const bumpIndex = () => void (indexStale = true);

/** Ids of the kept deleted messages in a channel. */
export function deletedIn(channelId: string): string[] {
    if (indexStale) {
        deletedByChannel.clear();
        for (const [id, log] of logs) {
            if (!log.deleted || !log.raw) continue;
            const list = deletedByChannel.get(log.channelId);
            if (list) list.push(id);
            else deletedByChannel.set(log.channelId, [id]);
        }
        indexStale = false;
    }
    return deletedByChannel.get(channelId) ?? [];
}

const BACKUP_FILE = `${LOG_FILE}.bak`;
let loaded = false;
let loading = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function mergeFile(text: string): boolean {
    const file = JSON.parse(text) as LogFile;
    if (file?.version !== FILE_VERSION || !file.logs) return false;
    for (const [id, log] of Object.entries(file.logs)) {
        if (!logs.has(id)) logs.set(id, log);
    }
    return true;
}

/** Merges saved logs in; anything logged since startup wins over the saved copy. */
export async function loadLogs() {
    loaded = false;
    loading = true;

    try {
        if (await fileExists(LOG_FILE)) {
            const text = await readFile(LOG_FILE);
            // A copy of the last file that read fine, in case a later save is cut short.
            if (mergeFile(text) && text.length > 2) writeFile(BACKUP_FILE, text).catch(() => { });
        }
    } catch (e) {
        console.error("[Deltalogger] Couldn't read saved logs, trying the backup copy", e);
        // Keep the damaged file so the next save doesn't destroy what might still be recovered.
        try {
            await writeFile(`${LOG_FILE}.damaged`, await readFile(LOG_FILE));
        } catch { }
        try {
            if (await fileExists(BACKUP_FILE)) mergeFile(await readFile(BACKUP_FILE));
        } catch (e2) {
            console.error("[Deltalogger] The backup copy couldn't be read either, starting fresh", e2);
        }
    }

    bumpIndex();
    loading = false;
    loaded = true;
}

export const isLoaded = () => loaded;

function prune() {
    const { maxLogs, keepDays } = getSettings();
    if (keepDays > 0) {
        const cutoff = Date.now() - keepDays * 86_400_000;
        for (const [id, log] of logs) if (log.touched < cutoff) logs.delete(id);
        bumpIndex();
    }
    const limit = maxLogs > 0 ? maxLogs : MAX_LOGS;
    if (logs.size <= limit) return;
    const oldest = [...logs.entries()].sort(([, a], [, b]) => a.touched - b.touched);
    for (const [id] of oldest.slice(0, logs.size - limit)) logs.delete(id);
    bumpIndex();
}

/** Saves soon, batching bursts of deletes/edits into one write. */
export function scheduleSave() {
    if (!getSettings().persist) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 1000);
}

export async function saveNow() {
    saveTimer = undefined;
    // Saving before the saved logs are read back would overwrite them with only this launch's.
    if (!loaded) {
        if (loading) saveTimer = setTimeout(saveNow, 1000);
        return;
    }
    prune();
    const file: LogFile = { version: FILE_VERSION, logs: Object.fromEntries(logs) };
    try {
        await writeFile(LOG_FILE, JSON.stringify(file));
    } catch (e) {
        console.error("[Deltalogger] Couldn't save logs", e);
    }
}

export function logFor(id: string, channelId: string, guildId?: string): Log {
    let log = logs.get(id);
    if (!log) {
        log = { channelId, guildId, deleted: false, edits: [], touched: Date.now() };
        logs.set(id, log);
    }
    return log;
}

export function counts() {
    let deleted = 0, edited = 0, ghostPings = 0;
    for (const log of logs.values()) {
        if (log.deleted) deleted++;
        if (log.edits.length) edited++;
        if (log.ghostPing) ghostPings++;
    }
    return { deleted, edited, ghostPings, total: logs.size };
}

/** Adds or removes an id from one of the ignore lists. */
export function setIgnored(list: "ignoredUsers" | "ignoredChannels" | "ignoredGuilds", id: string, ignored: boolean) {
    const current = [...(getSettings()[list] ?? [])];
    const next = ignored ? [...new Set([...current, id])] : current.filter(x => x !== id);
    settingsStore[list] = next;
}
