/**
 * Friends backup: a list of who you're friends with, your group chats and your servers, for each
 * account you use, so losing an account (hacked, banned, deleted) doesn't mean losing track of
 * everyone.
 *
 * Saved on this phone in pyoncord/friends/, refreshed once a day, and exportable as text you can
 * keep anywhere. Only names and IDs, nothing private: it's what anyone in your friends list can
 * already see.
 */
import { readFile, writeFile } from "@lib/api/native/fs";
import { findByStoreNameLazy } from "@metro/wrappers";

const RelationshipStore = findByStoreNameLazy("RelationshipStore");
const UserStore = findByStoreNameLazy("UserStore");
const GuildStore = findByStoreNameLazy("GuildStore");
const ChannelStore = findByStoreNameLazy("ChannelStore");

const DIR = "friends";
const INDEX = `${DIR}/index.json`;
const FRIEND = 1;
const GROUP_DM = 3;

export interface Person {
    id: string;
    username: string;
    displayName?: string;
    /** The nickname you gave them, if any. */
    nickname?: string;
}

export interface FriendsBackup {
    format: "deltacord-friends";
    version: 1;
    savedAt: number;
    account: Person;
    friends: Person[];
    groups: { id: string; name: string; members: Person[]; }[];
    servers: { id: string; name: string; invite?: string; }[];
    /** Friends in the previous backup who aren't friends any more, and when they were last seen. */
    gone: (Person & { lastSeen: number; })[];
}

export interface BackupIndexEntry {
    id: string;
    name: string;
    savedAt: number;
    friends: number;
}

function person(user: any, nickname?: string): Person {
    return {
        id: String(user?.id ?? ""),
        username: String(user?.username ?? "unknown"),
        displayName: user?.globalName || undefined,
        nickname: nickname || undefined,
    };
}

const byName = (a: Person, b: Person) => (a.displayName ?? a.username).localeCompare(b.displayName ?? b.username);

/** Who you're friends with right now (and the rest), read from Discord. */
export function collect(previous?: FriendsBackup | null): FriendsBackup {
    const me = UserStore.getCurrentUser?.();
    if (!me?.id) throw new Error("You aren't logged in");

    const relationships: Record<string, number> = RelationshipStore.getMutableRelationships?.() ?? RelationshipStore.getRelationships?.() ?? {};
    const entries = relationships instanceof Map ? [...relationships.entries()] : Object.entries(relationships);
    const friends = entries
        .filter(([, type]) => (typeof type === "object" ? (type as any)?.type : type) === FRIEND)
        .map(([id]) => person(UserStore.getUser?.(id) ?? { id }, RelationshipStore.getNickname?.(id)))
        .sort(byName);

    const groups = Object.values(ChannelStore.getMutablePrivateChannels?.() ?? ChannelStore.getSortedPrivateChannels?.() ?? {})
        .filter((c: any) => c?.type === GROUP_DM)
        .map((c: any) => ({
            id: String(c.id),
            name: String(c.name || (c.recipients ?? []).map((id: string) => UserStore.getUser?.(id)?.username ?? id).join(", ")),
            members: (c.recipients ?? []).map((id: string) => person(UserStore.getUser?.(id) ?? { id })),
        }));

    const servers = Object.values(GuildStore.getGuilds?.() ?? {})
        .map((g: any) => ({ id: String(g.id), name: String(g.name), invite: g.vanityURLCode ? `discord.gg/${g.vanityURLCode}` : undefined }))
        .sort((a, b) => a.name.localeCompare(b.name));

    // Anyone who was a friend before and isn't now, kept so they aren't lost either.
    const now = Date.now();
    const ids = new Set(friends.map(f => f.id));
    const gone = [
        ...(previous?.gone ?? []).filter(p => !ids.has(p.id)),
        ...(previous?.friends ?? []).filter(p => !ids.has(p.id)).map(p => ({ ...p, lastSeen: previous!.savedAt })),
    ].filter((p, i, all) => all.findIndex(q => q.id === p.id) === i).slice(0, 500);

    return { format: "deltacord-friends", version: 1, savedAt: now, account: person(me), friends, groups, servers, gone };
}

export async function readIndex(): Promise<BackupIndexEntry[]> {
    try {
        return JSON.parse(await readFile(INDEX));
    } catch {
        return [];
    }
}

export async function readBackup(accountId: string): Promise<FriendsBackup | null> {
    try {
        return JSON.parse(await readFile(`${DIR}/${accountId.replace(/\D/g, "")}.json`));
    } catch {
        return null;
    }
}

/** Saves the logged-in account's friends, keeping track of anyone who's gone since last time. */
export async function saveFriendsBackup(): Promise<FriendsBackup> {
    const me = UserStore.getCurrentUser?.();
    const backup = collect(me?.id ? await readBackup(String(me.id)) : null);
    await writeFile(`${DIR}/${backup.account.id}.json`, JSON.stringify(backup));
    const index = (await readIndex()).filter(e => e.id !== backup.account.id);
    index.unshift({
        id: backup.account.id,
        name: backup.account.displayName ?? backup.account.username,
        savedAt: backup.savedAt,
        friends: backup.friends.length,
    });
    await writeFile(INDEX, JSON.stringify(index));
    return backup;
}

/** Once a day, after Discord has loaded your friends. */
export async function autoSaveFriends() {
    try {
        const me = UserStore.getCurrentUser?.();
        if (!me?.id) return;
        const last = await readBackup(String(me.id));
        if (last && Date.now() - last.savedAt < 20 * 3_600_000) return;
        const fresh = collect(last);
        // Discord sometimes starts with an empty list; don't save over a real one with that.
        if (last && last.friends.length > 5 && fresh.friends.length === 0) return;
        await saveFriendsBackup();
    } catch { }
}

const line = (p: Person) => {
    const shown = p.nickname ?? p.displayName;
    return `${shown && shown !== p.username ? `${shown} (@${p.username})` : `@${p.username}`} · ${p.id}`;
};

/** The backup as plain text to keep anywhere (notes, email, another app). */
export function asText(b: FriendsBackup): string {
    const out = [
        `Deltacord friends backup for @${b.account.username} (${b.account.id})`,
        `Saved ${new Date(b.savedAt).toLocaleString()}`,
        "",
        `FRIENDS (${b.friends.length})`,
        ...b.friends.map(line),
    ];
    if (b.groups.length) {
        out.push("", `GROUP CHATS (${b.groups.length})`);
        for (const g of b.groups) out.push(`${g.name}: ${g.members.map(m => `@${m.username}`).join(", ")}`);
    }
    if (b.servers.length) {
        out.push("", `SERVERS (${b.servers.length})`);
        for (const s of b.servers) out.push(`${s.name}${s.invite ? ` · ${s.invite}` : ""} · ${s.id}`);
    }
    if (b.gone.length) {
        out.push("", `NO LONGER FRIENDS (${b.gone.length})`);
        for (const p of b.gone) out.push(`${line(p)} · last seen ${new Date(p.lastSeen).toLocaleDateString()}`);
    }
    return out.join("\n");
}
