/**
 * Deltalogger's event log: everything that happens around messages.
 *
 * - People: joined, left, banned, unbanned; roles given or taken; nickname changes
 * - Places: channels and threads deleted
 * - Voice: joined, left or moved between voice channels
 * - Reactions: taken off a message (one, an emoji's, or all of them)
 * - Pins: messages pinned and unpinned
 * - Names: anyone's old usernames, display names and avatars
 *
 * Each kind has its own switch (EventKind), and the ignore lists, "only DMs" and bot settings
 * from message logging apply here too. Events are read from Discord's actions before its stores
 * change, so the old value (old nickname, old roles, the channel someone left) is still there.
 * Kept in pyoncord/deltacord-events.json, newest last, trimmed by count and age.
 */
import { intercept } from "@lib/api/flux";
import { fileExists, readFile, writeFile } from "@lib/api/native/fs";
import { findByStoreNameLazy } from "@metro/wrappers";

import { getSettings, settingsStore } from "./store";

const UserStore = findByStoreNameLazy("UserStore");
const GuildMemberStore = findByStoreNameLazy("GuildMemberStore");
const GuildStore = findByStoreNameLazy("GuildStore");
const ChannelStore = findByStoreNameLazy("ChannelStore");
const VoiceStateStore = findByStoreNameLazy("VoiceStateStore");
const MessageStore = findByStoreNameLazy("MessageStore");
const SelectedChannelStore = findByStoreNameLazy("SelectedChannelStore");

export type EventKind =
    | "join" | "leave" | "ban" | "unban" | "roles" | "nickname"
    | "channelDeleted" | "threadDeleted"
    | "voice"
    | "reaction"
    | "pin"
    | "name" | "avatar";

export const EVENT_KINDS: { kind: EventKind; label: string; about: string; group: string; }[] = [
    { kind: "join", label: "Joins", about: "Someone joined a server", group: "People" },
    { kind: "leave", label: "Leaves", about: "Someone left or was kicked", group: "People" },
    { kind: "ban", label: "Bans", about: "Someone was banned", group: "People" },
    { kind: "unban", label: "Unbans", about: "A ban was lifted", group: "People" },
    { kind: "roles", label: "Role changes", about: "Roles given or taken away", group: "People" },
    { kind: "nickname", label: "Nickname changes", about: "Server nicknames changed", group: "People" },
    { kind: "channelDeleted", label: "Deleted channels", about: "A channel was deleted, with its name and topic", group: "Places" },
    { kind: "threadDeleted", label: "Deleted threads", about: "A thread or forum post was deleted", group: "Places" },
    { kind: "voice", label: "Voice", about: "Someone joined, left or moved between voice channels", group: "Voice" },
    { kind: "reaction", label: "Removed reactions", about: "A reaction was taken off a message", group: "Messages" },
    { kind: "pin", label: "Pins", about: "Messages pinned and unpinned", group: "Messages" },
    { kind: "name", label: "Name history", about: "Old usernames and display names", group: "Names" },
    { kind: "avatar", label: "Avatar history", about: "Old profile pictures", group: "Names" },
];

/** Voice events: only calls you're in (and DMs), or every voice channel in your servers. */
export type VoiceScope = "mine" | "all";

export interface LoggedEvent {
    id: string;
    kind: EventKind;
    at: number;
    guildId?: string;
    channelId?: string;
    /** Who it happened to (or who did it, for reactions). */
    userId?: string;
    /** Their name at the time, so it still reads right after they change it. */
    userName?: string;
    /** What happened, in a line: "left #general", "took off 😭", "Sam → Samantha". */
    text: string;
    /** For names and avatars: the old and new value (avatars as picture links). */
    before?: string | null;
    after?: string | null;
    /** For reactions and pins: the message. */
    messageId?: string;
}

const FILE = "deltacord-events.json";
const KNOWN_FILE = "deltacord-known-names.json";
const MAX_EVENTS_DEFAULT = 5000;
const MAX_KNOWN = 20000;

export const events: LoggedEvent[] = [];
/** Last name and avatar seen for each person, to notice changes. */
const known = new Map<string, { u: string; g?: string | null; a?: string | null; }>();
export const eventStats = { seen: 0, logged: 0, error: "" };
const listeners = new Set<() => void>();
export const onEventsChanged = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

export function eventOn(kind: EventKind): boolean {
    const chosen = getSettings().eventKinds ?? {};
    // Names and pins on by default; the rest you turn on (they can be busy in big servers).
    const defaults: Partial<Record<EventKind, boolean>> = { name: true, avatar: true, pin: true, reaction: true, channelDeleted: true, threadDeleted: true, ban: true, unban: true };
    return chosen[kind] ?? defaults[kind] ?? false;
}

export function setEventOn(kind: EventKind, on: boolean) {
    settingsStore.eventKinds = { ...(getSettings().eventKinds ?? {}), [kind]: on };
}

const myId = () => UserStore.getCurrentUser?.()?.id;
const nameOf = (user: any) => String(user?.globalName ?? user?.global_name ?? user?.username ?? "someone");
const channelName = (id?: string) => {
    const c = id ? ChannelStore.getChannel?.(id) : undefined;
    return c?.name ? `#${c.name}` : "a channel";
};
export const avatarUrl = (userId: string, hash?: string | null) =>
    hash ? `https://cdn.discordapp.com/avatars/${userId}/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=256` : null;

/** The ignore lists and "only DMs" from message logging, for events too. */
function allowed(guildId?: string, channelId?: string, userId?: string, bot?: boolean): boolean {
    const s = getSettings();
    if (userId && s.ignoredUsers?.includes(userId)) return false;
    if (guildId && s.ignoredGuilds?.includes(guildId)) return false;
    if (channelId && s.ignoredChannels?.includes(channelId)) return false;
    if (s.onlyDMs && guildId) return false;
    if (s.ignoreBots && bot) return false;
    if (s.ignoreSelf && userId && userId === myId()) return false;
    return true;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let loaded = false;

function add(e: Omit<LoggedEvent, "id" | "at"> & { at?: number; }) {
    if (!eventOn(e.kind)) return;
    if (!allowed(e.guildId, e.channelId, e.userId)) return;
    const event: LoggedEvent = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), ...e };
    events.push(event);
    eventStats.logged++;
    trim();
    schedule();
    for (const fn of listeners) try { fn(); } catch { }
    try {
        if ((getSettings().eventToasts ?? {})[e.kind]) require("@lib/ui/toasts").showToast(`${e.userName ? `${e.userName} ` : ""}${e.text}`);
    } catch { }
}

function trim() {
    const s = getSettings();
    const max = s.maxEvents > 0 ? s.maxEvents : MAX_EVENTS_DEFAULT;
    if (s.keepDays > 0) {
        const cutoff = Date.now() - s.keepDays * 86_400_000;
        while (events.length && events[0].at < cutoff) events.shift();
    }
    if (events.length > max) events.splice(0, events.length - max);
}

function schedule() {
    if (!getSettings().persist) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveEvents, 2000);
}

export async function saveEvents() {
    saveTimer = undefined;
    if (!loaded) return;
    try {
        await writeFile(FILE, JSON.stringify({ version: 1, events }));
        await writeFile(KNOWN_FILE, JSON.stringify([...known].slice(-MAX_KNOWN)));
    } catch (e) {
        eventStats.error = String((e as Error)?.message ?? e);
    }
}

async function loadEvents() {
    try {
        if (await fileExists(FILE)) {
            const file = JSON.parse(await readFile(FILE));
            if (Array.isArray(file?.events)) events.unshift(...file.events.filter((e: any) => e?.kind && e?.at));
        }
        if (await fileExists(KNOWN_FILE)) {
            for (const [id, v] of JSON.parse(await readFile(KNOWN_FILE))) if (!known.has(id)) known.set(id, v);
        }
    } catch (e) {
        eventStats.error = `Couldn't read saved events: ${String((e as Error)?.message ?? e)}`;
    }
    events.sort((a, b) => a.at - b.at);
    loaded = true;
    trim();
}

export function clearEvents() {
    events.length = 0;
    known.clear();
    loaded = true;
    saveEvents();
    for (const fn of listeners) try { fn(); } catch { }
}

/** A person was seen: note a changed name or avatar. */
function seeUser(user: any, guildId?: string) {
    const id = user?.id;
    if (!id || !user.username) return;
    const now = { u: String(user.username), g: user.global_name ?? user.globalName ?? null, a: user.avatar ?? null };
    const before = known.get(id);
    known.set(id, now);
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value as string);
    if (!before) return;
    if (before.u !== now.u || (before.g ?? null) !== (now.g ?? null)) {
        const was = before.g ? `${before.g} (@${before.u})` : `@${before.u}`;
        const is = now.g ? `${now.g} (@${now.u})` : `@${now.u}`;
        add({ kind: "name", guildId, userId: id, userName: now.g ?? now.u, text: `was ${was}, now ${is}`, before: was, after: is });
    }
    if ((before.a ?? null) !== (now.a ?? null) && user.avatar !== undefined) {
        add({ kind: "avatar", guildId, userId: id, userName: now.g ?? now.u, text: "changed their profile picture", before: avatarUrl(id, before.a), after: avatarUrl(id, now.a) });
    }
}

const emojiText = (emoji: any) => emoji?.id ? `:${emoji.name ?? "emoji"}:` : String(emoji?.name ?? "a reaction");

/** Voice events go only for calls you're in, DMs, or (if you chose) every voice channel. */
function voiceWanted(guildId: string | undefined, channels: (string | null | undefined)[]) {
    if (!guildId) return true;
    if ((getSettings().voiceScope ?? "mine") === "all") return true;
    let mine: string | undefined;
    try {
        mine = VoiceStateStore.getVoiceStateForUser?.(myId())?.channelId ?? SelectedChannelStore.getVoiceChannelId?.();
    } catch { }
    return !!mine && channels.includes(mine);
}

function onAction(p: any) {
    eventStats.seen++;
    switch (p.type) {
        case "GUILD_MEMBER_ADD":
            seeUser(p.user, p.guildId);
            add({ kind: "join", guildId: p.guildId, userId: p.user?.id, userName: nameOf(p.user), text: `joined ${GuildStore.getGuild?.(p.guildId)?.name ?? "the server"}` });
            return;
        case "GUILD_MEMBER_REMOVE":
            add({ kind: "leave", guildId: p.guildId, userId: p.user?.id, userName: nameOf(p.user), text: `left or was kicked from ${GuildStore.getGuild?.(p.guildId)?.name ?? "the server"}` });
            return;
        case "GUILD_BAN_ADD":
            add({ kind: "ban", guildId: p.guildId, userId: p.user?.id, userName: nameOf(p.user), text: `was banned from ${GuildStore.getGuild?.(p.guildId)?.name ?? "the server"}` });
            return;
        case "GUILD_BAN_REMOVE":
            add({ kind: "unban", guildId: p.guildId, userId: p.user?.id, userName: nameOf(p.user), text: `was unbanned from ${GuildStore.getGuild?.(p.guildId)?.name ?? "the server"}` });
            return;
        case "GUILD_MEMBER_UPDATE": {
            const user = p.user;
            if (!user?.id) return;
            seeUser(user, p.guildId);
            const old = GuildMemberStore.getMember?.(p.guildId, user.id);
            if (!old) return;
            if (Array.isArray(p.roles) && Array.isArray(old.roles)) {
                const added = p.roles.filter((r: string) => !old.roles.includes(r));
                const removed = old.roles.filter((r: string) => !p.roles.includes(r));
                const roleName = (id: string) => GuildStore.getRole?.(p.guildId, id)?.name ?? GuildStore.getGuild?.(p.guildId)?.roles?.[id]?.name ?? "a role";
                if (added.length || removed.length) {
                    const parts = [
                        added.length ? `got ${added.map(roleName).join(", ")}` : "",
                        removed.length ? `lost ${removed.map(roleName).join(", ")}` : "",
                    ].filter(Boolean);
                    add({ kind: "roles", guildId: p.guildId, userId: user.id, userName: nameOf(user), text: parts.join(" and ") });
                }
            }
            if ("nick" in p && (p.nick ?? null) !== (old.nick ?? null)) {
                add({ kind: "nickname", guildId: p.guildId, userId: user.id, userName: nameOf(user), text: `nickname ${old.nick ? `"${old.nick}"` : "(none)"} → ${p.nick ? `"${p.nick}"` : "(none)"}`, before: old.nick ?? null, after: p.nick ?? null });
            }
            return;
        }
        case "PRESENCE_UPDATES":
            for (const u of p.updates ?? []) if (u?.user?.username) seeUser(u.user, u.guildId);
            return;
        case "USER_UPDATE":
            seeUser(p.user);
            return;
        case "MESSAGE_CREATE":
            if (p.message?.author) seeUser(p.message.author, p.guildId);
            return;
        case "CHANNEL_DELETE": {
            const c = p.channel;
            if (!c?.id) return;
            const isThread = c.type === 10 || c.type === 11 || c.type === 12;
            const stored = ChannelStore.getChannel?.(c.id) ?? c;
            add({
                kind: isThread ? "threadDeleted" : "channelDeleted",
                guildId: c.guild_id ?? c.guildId,
                channelId: c.id,
                text: `${isThread ? "thread" : "channel"} ${stored.name ? `#${stored.name}` : ""} was deleted${stored.topic ? ` (topic: ${String(stored.topic).slice(0, 120)})` : ""}`,
            });
            return;
        }
        case "THREAD_DELETE": {
            const c = p.channel;
            if (!c?.id) return;
            const stored = ChannelStore.getChannel?.(c.id) ?? c;
            add({ kind: "threadDeleted", guildId: c.guild_id ?? c.guildId, channelId: c.id, text: `thread ${stored.name ? `"${stored.name}"` : ""} was deleted` });
            return;
        }
        case "VOICE_STATE_UPDATES":
            for (const v of p.voiceStates ?? []) {
                const userId = v?.userId;
                if (!userId) continue;
                let before: string | null | undefined;
                try {
                    before = VoiceStateStore.getVoiceStateForUser?.(userId)?.channelId ?? null;
                } catch { }
                const after = v.channelId ?? null;
                if (before === after || before === undefined) continue;
                if (!voiceWanted(v.guildId, [before, after])) continue;
                const user = UserStore.getUser?.(userId);
                const text = !before ? `joined ${channelName(after!)}` : !after ? `left ${channelName(before)}` : `moved from ${channelName(before)} to ${channelName(after)}`;
                add({ kind: "voice", guildId: v.guildId, channelId: after ?? before ?? undefined, userId, userName: nameOf(user), text });
            }
            return;
        case "MESSAGE_REACTION_REMOVE": {
            const user = UserStore.getUser?.(p.userId);
            add({ kind: "reaction", channelId: p.channelId, guildId: ChannelStore.getChannel?.(p.channelId)?.guild_id, messageId: p.messageId, userId: p.userId, userName: nameOf(user), text: `took off ${emojiText(p.emoji)}` });
            return;
        }
        case "MESSAGE_REACTION_REMOVE_EMOJI":
            add({ kind: "reaction", channelId: p.channelId, guildId: p.guildId, messageId: p.messageId, text: `every ${emojiText(p.emoji)} reaction was cleared off a message` });
            return;
        case "MESSAGE_REACTION_REMOVE_ALL":
            add({ kind: "reaction", channelId: p.channelId, messageId: p.messageId, text: "all reactions were cleared off a message" });
            return;
        case "MESSAGE_UPDATE": {
            const m = p.message;
            if (!m?.id || typeof m.pinned !== "boolean") return;
            const old = MessageStore.getMessage?.(m.channel_id, m.id);
            if (!old || old.pinned === m.pinned) return;
            const author = m.author ?? old.author;
            add({
                kind: "pin",
                channelId: m.channel_id,
                guildId: m.guild_id ?? ChannelStore.getChannel?.(m.channel_id)?.guild_id,
                messageId: m.id,
                userId: author?.id,
                userName: nameOf(author),
                text: `${m.pinned ? "message was pinned" : "message was unpinned"}: "${String(old.content ?? "").slice(0, 120)}"`,
            });
            return;
        }
    }
}

/** Starts the event log; returns how to stop it. */
export function startEvents(): () => void {
    loadEvents();
    const undo = intercept(p => {
        try {
            onAction(p);
        } catch (e) {
            eventStats.error = String((e as Error)?.message ?? e);
        }
        return undefined;
    });
    return () => {
        undo();
        if (saveTimer) saveEvents();
    };
}
