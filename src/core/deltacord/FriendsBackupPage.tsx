import { showToast } from "@lib/ui/toasts";
import { clipboard, url } from "@metro/common";
import { Button, Stack, TableRow, TableRowGroup, Text } from "@metro/common/components";
import { useEffect, useState } from "react";
import { ScrollView, Share } from "react-native";

import { asText, BackupIndexEntry, FriendsBackup, Person, readBackup, readIndex, saveFriendsBackup } from "./friendsBackup";

const when = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** Tapping someone: copy their username for Add Friend, or open their profile. */
function PersonRow({ p, subLabel }: { p: Person; subLabel?: string; }) {
    const shown = p.nickname ?? p.displayName ?? p.username;
    return <TableRow
        label={shown}
        subLabel={subLabel ?? (shown !== p.username ? `@${p.username}` : undefined)}
        trailing={<TableRow.TrailingText text="Copy" />}
        onPress={() => {
            clipboard.setString(p.username);
            showToast(`Copied @${p.username}. Paste it in Add Friend.`);
        }}
        onLongPress={() => url.openURL(`https://discord.com/users/${p.id}`)}
    />;
}

export default function FriendsBackupPage() {
    const [index, setIndex] = useState<BackupIndexEntry[]>();
    const [open, setOpen] = useState<FriendsBackup | null>(null);
    const [message, setMessage] = useState<{ text: string; bad?: boolean; }>();
    const [showAll, setShowAll] = useState(false);

    const load = async (pick?: string) => {
        const list = await readIndex();
        setIndex(list);
        const id = pick ?? open?.account.id ?? list[0]?.id;
        if (id) setOpen(await readBackup(id));
    };
    useEffect(() => void load(), []);

    const share = async (b: FriendsBackup) => {
        try {
            await Share.share({ title: `Friends of @${b.account.username}`, message: asText(b) });
        } catch {
            clipboard.setString(asText(b));
            setMessage({ text: "Copied the list instead. Paste it somewhere safe." });
        }
    };

    const friends = open?.friends ?? [];
    const shownFriends = showAll ? friends : friends.slice(0, 60);

    return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }}>
        <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={20}>
            <Text variant="text-sm/medium" color="text-muted">
                Keeps a list of your friends, group chats and servers, saved once a day for each account you use. If you ever lose an account, the list is still here, so you can find everyone again. Share it somewhere outside your phone too, like your notes or email, so it survives even if your phone doesn't.
            </Text>
            {message && <Text variant="text-sm/semibold" color={message.bad ? "text-danger" : "text-positive"}>{message.text}</Text>}

            <Stack spacing={8}>
                <Button text="Save now" onPress={async () => {
                    try {
                        const b = await saveFriendsBackup();
                        setMessage({ text: `Saved ${b.friends.length} friends, ${b.groups.length} group chats and ${b.servers.length} servers.` });
                        load(b.account.id);
                    } catch (e) {
                        setMessage({ text: String((e as Error)?.message ?? e), bad: true });
                    }
                }} />
                {open && <Button variant="secondary" text="Share as text" onPress={() => share(open)} />}
                {open && <Button variant="secondary" text="Copy as text" onPress={() => {
                    clipboard.setString(asText(open));
                    setMessage({ text: "Copied. Paste it somewhere safe." });
                }} />}
            </Stack>

            {index && index.length > 1 && <TableRowGroup title="Accounts">
                {index.map(e => <TableRow
                    key={e.id}
                    label={e.name}
                    subLabel={`${e.friends} friends · ${when(e.savedAt)}`}
                    trailing={open?.account.id === e.id ? <TableRow.TrailingText text="Showing" /> : undefined}
                    onPress={() => load(e.id)}
                />)}
            </TableRowGroup>}

            {index?.length === 0 && <Text variant="text-md/medium" color="text-muted">Nothing saved yet. Tap Save now, or it saves on its own within a day.</Text>}

            {open && <>
                <Text variant="text-xs/medium" color="text-muted">
                    {`@${open.account.username} · saved ${when(open.savedAt)}. Tap someone to copy their username for Add Friend; long-press to open their profile.`}
                </Text>
                <TableRowGroup title={`Friends (${friends.length})`}>
                    {shownFriends.map(p => <PersonRow key={p.id} p={p} />)}
                    {!showAll && friends.length > shownFriends.length && <TableRow
                        label={`Show all ${friends.length}`}
                        onPress={() => setShowAll(true)}
                    />}
                </TableRowGroup>
                {open.groups.length > 0 && <TableRowGroup title={`Group chats (${open.groups.length})`}>
                    {open.groups.map(g => <TableRow
                        key={g.id}
                        label={g.name}
                        subLabel={g.members.map(m => `@${m.username}`).join(", ")}
                    />)}
                </TableRowGroup>}
                {open.servers.length > 0 && <TableRowGroup title={`Servers (${open.servers.length})`}>
                    {open.servers.map(s => <TableRow
                        key={s.id}
                        label={s.name}
                        subLabel={s.invite ?? "No public invite; ask someone there for one"}
                        onPress={s.invite ? () => url.openURL(`https://${s.invite}`) : undefined}
                    />)}
                </TableRowGroup>}
                {open.gone.length > 0 && <TableRowGroup title={`No longer friends (${open.gone.length})`}>
                    {open.gone.map(p => <PersonRow key={p.id} p={p} subLabel={`@${p.username} · last seen ${new Date(p.lastSeen).toLocaleDateString()}`} />)}
                </TableRowGroup>}
            </>}
        </Stack>
    </ScrollView>;
}
