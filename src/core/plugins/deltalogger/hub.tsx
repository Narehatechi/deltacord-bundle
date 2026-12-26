/**
 * The new log browser: one page with tabs for Messages, Events, Pictures, People and Numbers,
 * drawn in the chosen look (Classic or Deltarune).
 */
import { findAssetId } from "@lib/api/assets";
import { openAlert } from "@lib/ui/alerts";
import { showToast } from "@lib/ui/toasts";
import { clipboard, NavigationNative } from "@metro/common";
import { AlertActionButton, AlertActions, AlertModal, Button, Text } from "@metro/common/components";
import { findByProps, findByStoreNameLazy } from "@metro/wrappers";
import Search from "@ui/components/Search";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Image, Linking, Pressable, ScrollView, View } from "react-native";

import LogBrowser, { LogStats } from "./browser";
import { ago } from "./diff";
import { EVENT_KINDS, EventKind, events, LoggedEvent, onEventsChanged } from "./events";
import { currentLook, Look } from "./look";
import { keptPictures } from "./media";
import { logs } from "./store";

const ChannelStore = findByStoreNameLazy("ChannelStore");
const GuildStore = findByStoreNameLazy("GuildStore");
const UserStore = findByStoreNameLazy("UserStore");

type Tab = "messages" | "events" | "pictures" | "people" | "numbers";
const TABS: { tab: Tab; label: string; }[] = [
    { tab: "messages", label: "Messages" },
    { tab: "events", label: "Events" },
    { tab: "pictures", label: "Pictures" },
    { tab: "people", label: "People" },
    { tab: "numbers", label: "Numbers" },
];

const GROUPS = [...new Set(EVENT_KINDS.map(k => k.group))];
const groupOf = (kind: EventKind) => EVENT_KINDS.find(k => k.kind === kind)?.group ?? "Other";
const ICON: Record<string, string> = { People: "👥", Places: "#️⃣", Voice: "🔊", Messages: "💬", Names: "🪪" };

function placeLabel(e: { guildId?: string; channelId?: string; }) {
    try {
        const channel = e.channelId ? ChannelStore.getChannel?.(e.channelId) : undefined;
        const guild = GuildStore.getGuild?.(e.guildId ?? channel?.guild_id);
        if (guild && channel?.name) return `${guild.name} › #${channel.name}`;
        if (guild) return guild.name;
        if (channel?.name) return channel.name;
        if (channel) return "DM";
    } catch { }
    return "";
}

function useEventsVersion() {
    const [v, setV] = useState(0);
    useEffect(() => onEventsChanged(() => setV(n => n + 1)), []);
    return v;
}

const txt = (look: Look) => (look.text ? { color: look.text } : null);
const cap = (look: Look, t: string) => (look.upper ? t.toUpperCase() : t);

function jumpToMessage(channelId?: string, messageId?: string, guildId?: string) {
    if (!channelId) return;
    const guild = guildId ?? ChannelStore.getChannel?.(channelId)?.guild_id ?? "@me";
    const path = `/channels/${guild}/${channelId}${messageId ? `/${messageId}` : ""}`;
    try {
        const router = findByProps("transitionTo", "transitionToGuild");
        if (router?.transitionTo) return void router.transitionTo(path);
    } catch { }
    Linking.openURL(`https://discord.com${path}`);
}

function openEvent(e: LoggedEvent) {
    const lines = [
        `${e.userName ? `${e.userName} ` : ""}${e.text}`,
        placeLabel(e),
        new Date(e.at).toLocaleString(),
    ].filter(Boolean);
    openAlert(
        "deltacord-logged-event",
        <AlertModal
            title={EVENT_KINDS.find(k => k.kind === e.kind)?.label ?? "Event"}
            content={lines.join("\n")}
            extraContent={e.kind === "avatar" && (e.before || e.after) ? (
                <View style={{ flexDirection: "row", gap: 16, justifyContent: "center" }}>
                    {e.before && <Image source={{ uri: e.before }} style={{ width: 96, height: 96, borderRadius: 48 }} />}
                    {e.after && <Image source={{ uri: e.after }} style={{ width: 96, height: 96, borderRadius: 48 }} />}
                </View>
            ) : undefined}
            actions={<AlertActions>
                {e.channelId && e.kind !== "channelDeleted" && e.kind !== "threadDeleted" && (
                    <AlertActionButton text={e.messageId ? "Jump to message" : "Go there"} variant="primary" onPress={() => jumpToMessage(e.channelId, e.messageId, e.guildId)} />
                )}
                {e.kind === "avatar" && e.before && (
                    <AlertActionButton text="Open old picture" variant="secondary" onPress={() => void Linking.openURL(e.before!)} />
                )}
                <AlertActionButton
                    text="Copy"
                    variant="secondary"
                    onPress={() => {
                        clipboard.setString(lines.join("\n"));
                        showToast("Copied", findAssetId("CopyIcon"));
                    }}
                />
                <AlertActionButton text="Close" variant="secondary" />
            </AlertActions>}
        />
    );
}

function Chip({ look, on, label, onPress }: { look: Look; on: boolean; label: string; onPress: () => void; }) {
    if (!look.upper) return <Button size="sm" variant={on ? "primary" : "secondary"} text={label} onPress={onPress} />;
    return (
        <Pressable onPress={onPress} style={{ borderWidth: 2, borderColor: on ? look.accent : "#FFFFFF", paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "#000000" }}>
            <Text variant="text-sm/bold" style={{ color: on ? look.accent : "#FFFFFF" }}>{on ? `❤ ${label.toUpperCase()}` : label.toUpperCase()}</Text>
        </Pressable>
    );
}

function EventCard({ look, e, showWho = true }: { look: Look; e: LoggedEvent; showWho?: boolean; }) {
    return (
        <Pressable onPress={() => openEvent(e)} style={{ paddingVertical: 10, paddingHorizontal: 12, marginBottom: 6, ...look.card }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text variant="text-sm/semibold" numberOfLines={1} style={{ flexShrink: 1, ...txt(look) }}>
                    {`${ICON[groupOf(e.kind)] ?? "•"} ${placeLabel(e) || (EVENT_KINDS.find(k => k.kind === e.kind)?.label ?? "")}`}
                </Text>
                <Text variant="text-xs/medium" color="text-muted">{ago(e.at)}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
                {e.kind === "avatar" && e.before && <Image source={{ uri: e.before }} style={{ width: 32, height: 32, borderRadius: look.upper ? 0 : 16 }} />}
                <Text variant="text-md/normal" style={{ flexShrink: 1, ...txt(look) }} numberOfLines={3}>
                    {`${look.bullet}${showWho && e.userName ? `${e.userName} ` : ""}${e.text}`}
                </Text>
            </View>
        </Pressable>
    );
}

function EventsTab({ look, person }: { look: Look; person?: string; }) {
    const version = useEventsVersion();
    const [group, setGroup] = useState<string>("All");
    const [query, setQuery] = useState("");
    const list = useMemo(() => {
        const q = query.trim().toLowerCase();
        return events
            .filter(e => !person || e.userId === person)
            .filter(e => group === "All" || groupOf(e.kind) === group)
            .filter(e => !q || `${e.userName ?? ""} ${e.text} ${placeLabel(e)}`.toLowerCase().includes(q))
            .slice()
            .reverse();
    }, [version, group, query, person]);
    return (
        <View style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 12, paddingTop: 12, gap: 10 }}>
                <Search placeholder="Search events" onChangeText={setQuery} isRound={!look.upper} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {["All", ...GROUPS].map(g => <Chip key={g} look={look} on={group === g} label={g} onPress={() => setGroup(g)} />)}
                </ScrollView>
            </View>
            <FlatList
                data={list}
                keyExtractor={e => e.id}
                initialNumToRender={25}
                contentContainerStyle={{ padding: 12, paddingBottom: 48 }}
                ListEmptyComponent={<Empty look={look} text={events.length ? "Nothing matches." : "No events yet. Turn on the kinds you want in Deltalogger's settings, under Events."} />}
                renderItem={({ item }) => <EventCard look={look} e={item} showWho={!person} />}
            />
        </View>
    );
}

function Empty({ look, text }: { look: Look; text: string; }) {
    return <Text variant="text-md/medium" color="text-muted" style={{ textAlign: "center", marginTop: 32, ...txt(look) }}>{`${look.bullet}${text}`}</Text>;
}

function PicturesTab({ look }: { look: Look; }) {
    const pictures = useMemo(() => keptPictures(), []);
    return (
        <FlatList
            data={pictures}
            numColumns={3}
            keyExtractor={p => p.id}
            contentContainerStyle={{ padding: 8, paddingBottom: 48 }}
            ListEmptyComponent={<Empty look={look} text="No deleted pictures kept yet. Pictures are saved as messages arrive, so ones deleted later still show here and in the chat." />}
            renderItem={({ item }) => (
                <Pressable
                    style={{ flex: 1 / 3, aspectRatio: 1, padding: 4 }}
                    onPress={() => {
                        const log = logs.get(item.messageId);
                        const who = log?.raw?.author?.global_name ?? log?.raw?.author?.username ?? log?.author?.name ?? "Someone";
                        openAlert(
                            "deltacord-kept-picture",
                            <AlertModal
                                title={`${who} · deleted ${ago(log?.deletedAt ?? item.at)}`}
                                content={placeLabel({ channelId: item.channelId }) || undefined}
                                extraContent={item.type === "image" ? <Image source={{ uri: item.uri }} resizeMode="contain" style={{ width: "100%", aspectRatio: 1 }} /> : undefined}
                                actions={<AlertActions>
                                    <AlertActionButton text="Jump to message" variant="primary" onPress={() => jumpToMessage(item.channelId, item.messageId)} />
                                    <AlertActionButton text="Close" variant="secondary" />
                                </AlertActions>}
                            />
                        );
                    }}
                >
                    {item.type === "image"
                        ? <Image source={{ uri: item.uri }} style={{ flex: 1, borderRadius: look.upper ? 0 : 6, borderWidth: look.upper ? 2 : 0, borderColor: "#FFFFFF" }} />
                        : <View style={{ flex: 1, alignItems: "center", justifyContent: "center", ...look.card }}>
                            <Text variant="text-sm/bold" style={txt(look)}>{item.type === "video" ? "▶ VIDEO" : "FILE"}</Text>
                        </View>}
                </Pressable>
            )}
        />
    );
}

interface Person { id: string; name: string; deleted: number; edited: number; events: number; last: number; avatar?: string | null; }

function people(): Person[] {
    const map = new Map<string, Person>();
    const get = (id: string, name: string) => {
        let p = map.get(id);
        if (!p) map.set(id, p = { id, name, deleted: 0, edited: 0, events: 0, last: 0 });
        return p;
    };
    for (const log of logs.values()) {
        const id = log.raw?.author?.id ?? log.author?.id;
        if (!id) continue;
        const p = get(id, log.raw?.author?.global_name ?? log.raw?.author?.username ?? log.author?.name ?? "Someone");
        if (log.deleted) p.deleted++;
        else if (log.edits.length) p.edited++;
        p.last = Math.max(p.last, log.deletedAt ?? log.touched ?? 0);
    }
    for (const e of events) {
        if (!e.userId) continue;
        const p = get(e.userId, e.userName ?? "Someone");
        p.events++;
        if (e.userName) p.name = e.userName;
        p.last = Math.max(p.last, e.at);
    }
    for (const p of map.values()) {
        try {
            const u = UserStore.getUser?.(p.id);
            if (u?.avatar) p.avatar = `https://cdn.discordapp.com/avatars/${p.id}/${u.avatar}.png?size=64`;
        } catch { }
    }
    return [...map.values()].sort((a, b) => b.last - a.last);
}

function PeopleTab({ look }: { look: Look; }) {
    const navigation = NavigationNative.useNavigation();
    const [query, setQuery] = useState("");
    const all = useMemo(people, []);
    const list = all.filter(p => !query || p.name.toLowerCase().includes(query.trim().toLowerCase()));
    return (
        <View style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 12, paddingTop: 12 }}>
                <Search placeholder="Search people" onChangeText={setQuery} isRound={!look.upper} />
            </View>
            <FlatList
                data={list}
                keyExtractor={p => p.id}
                contentContainerStyle={{ padding: 12, paddingBottom: 48 }}
                ListEmptyComponent={<Empty look={look} text="Nobody yet." />}
                renderItem={({ item }) => (
                    <Pressable
                        onPress={() => navigation.push("BUNNY_CUSTOM_PAGE", { title: item.name, render: () => <PersonPage id={item.id} name={item.name} /> })}
                        style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 10, marginBottom: 6, ...look.card }}
                    >
                        {item.avatar
                            ? <Image source={{ uri: item.avatar }} style={{ width: 40, height: 40, borderRadius: look.upper ? 0 : 20 }} />
                            : <View style={{ width: 40, height: 40, borderRadius: look.upper ? 0 : 20, backgroundColor: "#4E5058" }} />}
                        <View style={{ flex: 1 }}>
                            <Text variant="text-md/semibold" numberOfLines={1} style={txt(look)}>{cap(look, item.name)}</Text>
                            <Text variant="text-xs/medium" color="text-muted">
                                {[item.deleted && `${item.deleted} deleted`, item.edited && `${item.edited} edited`, item.events && `${item.events} events`].filter(Boolean).join(" · ")}
                            </Text>
                        </View>
                    </Pressable>
                )}
            />
        </View>
    );
}

/** Everything about one person: their names and pictures over time, their events and messages. */
function PersonPage({ id, name }: { id: string; name: string; }) {
    const look = currentLook();
    const [tab, setTab] = useState<"history" | "messages" | "events">("history");
    const history = events.filter(e => e.userId === id && (e.kind === "name" || e.kind === "avatar" || e.kind === "nickname")).slice().reverse();
    return (
        <View style={{ flex: 1, backgroundColor: look.page }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, padding: 12 }}>
                <Chip look={look} on={tab === "history"} label="Names & pictures" onPress={() => setTab("history")} />
                <Chip look={look} on={tab === "messages"} label="Messages" onPress={() => setTab("messages")} />
                <Chip look={look} on={tab === "events"} label="Events" onPress={() => setTab("events")} />
                <Chip look={look} on={false} label="Copy ID" onPress={() => {
                    clipboard.setString(id);
                    showToast(`Copied ${name}'s ID`, findAssetId("CopyIcon"));
                }} />
            </ScrollView>
            {tab === "messages" ? <LogBrowser person={id} />
                : tab === "events" ? <EventsTab look={look} person={id} />
                    : <FlatList
                        data={history}
                        keyExtractor={e => e.id}
                        contentContainerStyle={{ padding: 12, paddingBottom: 48 }}
                        ListEmptyComponent={<Empty look={look} text="No name or picture changes seen yet. They're noticed from now on, whenever this person shows up." />}
                        renderItem={({ item }) => <EventCard look={look} e={item} showWho={false} />}
                    />}
        </View>
    );
}

export default function DeltaloggerHub({ start = "messages" }: { start?: Tab; }) {
    const [tab, setTab] = useState<Tab>(start);
    const look = currentLook();
    return (
        <View style={{ flex: 1, backgroundColor: look.page }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingTop: 12 }}>
                {TABS.map(t => <Chip key={t.tab} look={look} on={tab === t.tab} label={t.label} onPress={() => setTab(t.tab)} />)}
            </ScrollView>
            <View style={{ flex: 1 }}>
                {tab === "messages" ? <LogBrowser />
                    : tab === "events" ? <EventsTab look={look} />
                        : tab === "pictures" ? <PicturesTab look={look} />
                            : tab === "people" ? <PeopleTab look={look} />
                                : <LogStats />}
            </View>
        </View>
    );
}
