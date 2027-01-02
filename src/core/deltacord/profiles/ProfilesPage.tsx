/**
 * Profiles: save your Discord profile as it is now and put it back later, whole or in parts.
 * Main profiles are the ones everyone sees; server profiles are for one server, and can be put
 * on others too. Every load can be undone, and profiles move to and from Deltacord for PC.
 */
import { extrasSettings, getExtras } from "@core/deltacord/extras";
import { useProxy } from "@core/vendetta/storage";
import { findAssetId } from "@lib/api/assets";
import { openAlert } from "@lib/ui/alerts";
import { showToast } from "@lib/ui/toasts";
import { clipboard, NavigationNative } from "@metro/common";
import { AlertActionButton, AlertActions, AlertModal, Button, Stack, TableRow, TableRowGroup, TableSwitchRow, Text, TextInput } from "@metro/common/components";
import { findByStoreNameLazy } from "@metro/wrappers";
import { useEffect, useMemo, useState } from "react";
import { Image, ScrollView, View } from "react-native";

import { applyProfile, ApplyResult, partNames, pictureUrl } from "./discord";
import { exportProfiles, guildName, importProfiles, pickProfilesFile, saveCurrentProfile } from "./index";
import { PartId, partLabel, partsIn, PROFILE_EFFECT } from "./plan";
import {
    deleteProfile, dropHistory, duplicateProfile, HistoryEntry, listHistory, listProfiles, moveProfile, onProfilesChanged, putProfile, readPicture, renameProfile, SavedProfile,
} from "./storage";

const GuildStore = findByStoreNameLazy("GuildStore");
type Kind = "main" | "server";
type Tab = Kind | "undo";

const icon = (name: string) => {
    const id = findAssetId(name);
    return id ? <TableRow.Icon source={id} /> : undefined;
};

const round = (uri: string | null | undefined, size = 32) => uri
    ? <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
    : undefined;

const when = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const hex = (color: number) => `#${(color & 0xFFFFFF).toString(16).padStart(6, "0")}`;

/** Opening one box from another: the first has to close before the second can show. */
const next = (open: () => void) => () => void setTimeout(open, 300);

const say = (key: string, title: string, content: string, extra?: any) => openAlert(`deltacord-profile-${key}`, <AlertModal
    title={title}
    content={content}
    actions={<AlertActions>{extra}<AlertActionButton text="OK" variant="secondary" /></AlertActions>}
/>);

let working = false;
async function withWork<T>(message: string, work: () => Promise<T>): Promise<T | undefined> {
    if (working) {
        showToast("Still working on the last one…");
        return undefined;
    }
    working = true;
    showToast(message);
    try {
        return await work();
    } catch (e: any) {
        say("error", "That didn't work", e?.message ?? String(e));
        return undefined;
    } finally {
        working = false;
    }
}

// ------------------------------------------------------------------ prompts

function NamePrompt({ title, content, initial, confirm, onConfirm }: {
    title: string;
    content?: string;
    initial: string;
    confirm: string;
    onConfirm: (name: string) => void;
}) {
    const [value, setValue] = useState(initial);
    return (
        <AlertModal
            title={title}
            content={content}
            extraContent={<TextInput autoFocus isClearable size="md" value={value} onChange={setValue} returnKeyType="done" />}
            actions={<AlertActions>
                <AlertActionButton text={confirm} variant="primary" onPress={() => onConfirm(value.trim() || initial)} />
                <AlertActionButton text="Cancel" variant="secondary" />
            </AlertActions>}
        />
    );
}

function askName(title: string, initial: string, confirm: string, onConfirm: (name: string) => void, content?: string) {
    openAlert("deltacord-profile-name", <NamePrompt title={title} content={content} initial={initial} confirm={confirm} onConfirm={onConfirm} />);
}

function save(kind: Kind, label: string, guildId?: string, replaceId?: string) {
    void withWork("Saving profile…", async () => {
        const { profile, warning } = await saveCurrentProfile({ kind, guildId, label, replaceId });
        showToast(`★ Saved "${profile.label}"`, findAssetId("StarIcon"));
        if (warning) say("warning", "Saved, with one problem", warning);
    });
}

// ------------------------------------------------------------------ loading

function resultText(result: ApplyResult, kind: Kind) {
    const lines: string[] = [];
    if (result.changed.length) lines.push(`Changed: ${partNames(result.changed, kind)}.`);
    else if (!result.failed.length) lines.push("Nothing needed changing; you're already wearing this profile.");
    if (result.failed.length) {
        lines.push("", "Couldn't change:");
        for (const f of result.failed) lines.push(`• ${partLabel(f.part, kind)}: ${f.why}`);
        if (result.failed.some(f => /nitro|premium|subscri/i.test(f.why))) {
            lines.push("", "Banners, profile colours, name styles, server avatars and server bios need Nitro.");
        }
    }
    if (result.notes.length) lines.push("", ...result.notes);
    return lines.join("\n").trim();
}

function undo(entry: HistoryEntry) {
    void withWork("Putting it back…", async () => {
        const result = await applyProfile(entry.profile, { history: false });
        // Kept if something couldn't be put back, so you can try again.
        if (!result.failed.length) await dropHistory(entry.id);
        if (result.failed.length) say("undone", "Partly put back", resultText(result, entry.profile.kind));
        else showToast("Put back the way it was", findAssetId("CheckmarkLargeIcon"));
    });
}

async function undoById(id: string) {
    const entry = (await listHistory()).find(h => h.id === id);
    if (entry) undo(entry);
}

function load(profile: SavedProfile, options: { parts?: PartId[]; guildIds?: string[]; } = {}) {
    void withWork(`Putting on "${profile.label}"…`, async () => {
        const guildIds = profile.kind === "server" ? options.guildIds ?? [profile.guildId] : [undefined];
        if (guildIds.length === 1) {
            const result = await applyProfile(profile, { parts: options.parts, guildId: guildIds[0] });
            say(
                "loaded",
                result.failed.length ? "Partly loaded" : "Profile loaded",
                resultText(result, profile.kind),
                result.undoId && <AlertActionButton text="Undo" variant="primary" onPress={next(() => void undoById(result.undoId!))} />,
            );
            return;
        }
        // Several servers: one after another, with a pause so Discord doesn't mind.
        const lines: string[] = [];
        for (const [i, guildId] of guildIds.entries()) {
            if (i) await new Promise(r => setTimeout(r, 1500));
            const name = guildName(guildId!) ?? "A server";
            try {
                const result = await applyProfile(profile, { parts: options.parts, guildId });
                lines.push(`${name}: ${result.failed.length
                    ? `couldn't change ${partNames(result.failed.map(f => f.part), "server")} (${result.failed[0].why})`
                    : result.changed.length ? "done" : "already on"}`);
            } catch (e: any) {
                lines.push(`${name}: ${e?.message ?? e}`);
            }
        }
        say("loaded", "Finished", `${lines.join("\n")}\n\nEach can be undone in the Undo tab.`);
    });
}

function ServerIcon({ guild }: { guild: any; }) {
    return round(guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=64` : null) ?? icon("ServerIcon") ?? null;
}

/** Pick one server (`onPick`), or tick several (`onDone`). */
function ServerPicker({ onPick, onDone, ticked = [] }: { onPick?: (guildId: string) => void; onDone?: (guildIds: string[]) => void; ticked?: string[]; }) {
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState<string[]>(ticked);
    const guilds = useMemo(() => Object.values<any>(GuildStore.getGuilds?.() ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name))), []);
    const q = query.trim().toLowerCase();
    const shown = guilds.filter(g => !q || String(g.name).toLowerCase().includes(q));

    return (
        <View style={{ flex: 1 }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }} keyboardShouldPersistTaps="handled">
                <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={16}>
                    <TextInput size="md" isClearable value={query} onChange={setQuery} placeholder="Search servers" />
                    <TableRowGroup title={onDone ? "Which servers?" : "Which server's profile?"}>
                        {shown.map(g => onDone
                            ? <TableSwitchRow
                                key={g.id}
                                label={g.name}
                                icon={<ServerIcon guild={g} />}
                                value={picked.includes(g.id)}
                                onValueChange={(v: boolean) => setPicked(p => v ? [...p, g.id] : p.filter(x => x !== g.id))}
                            />
                            : <TableRow key={g.id} label={g.name} icon={<ServerIcon guild={g} />} arrow={true} onPress={() => onPick!(g.id)} />)}
                    </TableRowGroup>
                    {!shown.length && <Text variant="text-sm/medium" color="text-muted">No servers match.</Text>}
                </Stack>
            </ScrollView>
            {onDone && <View style={{ padding: 12, paddingBottom: 32 }}>
                <Button text={picked.length ? `Load on ${picked.length} server${picked.length === 1 ? "" : "s"}` : "Pick a server"} disabled={!picked.length} onPress={() => onDone(picked)} />
            </View>}
        </View>
    );
}

/** Which parts of a profile to put on. */
function PartsPicker({ profile, onDone }: { profile: SavedProfile; onDone: (parts: PartId[]) => void; }) {
    const all = partsIn(profile, profile.kind);
    const [on, setOn] = useState<PartId[]>(all);
    return (
        <View style={{ flex: 1 }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }}>
                <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={16}>
                    <TableRowGroup title={`Load from "${profile.label}"`}>
                        {all.map(id => <TableSwitchRow
                            key={id}
                            label={partLabel(id, profile.kind)}
                            value={on.includes(id)}
                            onValueChange={(v: boolean) => setOn(p => v ? [...p, id] : p.filter(x => x !== id))}
                        />)}
                    </TableRowGroup>
                    <Button
                        text={on.length === all.length ? "Turn all off" : "Turn all on"}
                        variant="secondary"
                        onPress={() => setOn(on.length === all.length ? [] : all)}
                    />
                </Stack>
            </ScrollView>
            <View style={{ padding: 12, paddingBottom: 32 }}>
                <Button text="Load these" disabled={!on.length} onPress={() => onDone(on)} />
            </View>
        </View>
    );
}

// ------------------------------------------------------------------ cards

/** Pictures bigger than this (as text) aren't read just for a preview; Discord's own copy is shown. */
const PREVIEW_LIMIT = 3_000_000;

/** A profile's picture for its card: the saved copy, so it shows even after Discord deletes it. */
function usePicture(profile: SavedProfile, which: "avatar" | "banner", size: number) {
    const has = which === "avatar" ? profile.hasAvatarImage : profile.hasBannerImage;
    const hash = which === "avatar" ? profile.avatarHash : profile.bannerHash;
    const [uri, setUri] = useState<string | null>(null);
    useEffect(() => {
        let gone = false;
        const online = pictureUrl(which, profile.userId, hash, profile.guildId, size);
        setUri(null);
        if (!has) setUri(online);
        else {
            void readPicture(profile.id, which).then(data => {
                if (!gone) setUri(data && (data.length <= PREVIEW_LIMIT || !online) ? data : online);
            });
        }
        return () => void (gone = true);
    }, [profile.id, profile.savedAt, hash, has]);
    return uri;
}

function Chip({ text }: { text: string; }) {
    return (
        <View style={{ borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: "rgba(128,128,128,0.25)" }}>
            <Text variant="text-xs/medium">{text}</Text>
        </View>
    );
}

const PRESENCE = { online: "Online", idle: "Idle", dnd: "Do Not Disturb", invisible: "Invisible" };

/** A saved profile, looking like a small Discord profile. */
function ProfileCard({ profile, note, children }: { profile: SavedProfile; note: string; children: any; }) {
    const avatar = usePicture(profile, "avatar", 128);
    const banner = usePicture(profile, "banner", 512);
    const colors = profile.themeColors?.length ? profile.themeColors.map(hex) : profile.accentColor != null ? [hex(profile.accentColor)] : [];
    const decoration = profile.avatarDecoration?.asset;
    const status = profile.customStatus;
    const chips = [
        profile.presence && PRESENCE[profile.presence],
        decoration && "Decoration",
        profile.collectibles?.some(c => c.type === PROFILE_EFFECT) && "Effect",
        profile.nameplate && "Nameplate",
        profile.nameStyle && "Name style",
        profile.primaryGuildId && `Tag: ${guildName(profile.primaryGuildId) ?? "a server"}`,
    ].filter(Boolean) as string[];

    return (
        <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors[1] ?? "rgba(128,128,128,0.35)", overflow: "hidden" }}>
            <View style={{ height: 72, backgroundColor: colors[0] ?? "rgba(128,128,128,0.25)" }}>
                {banner && <Image source={{ uri: banner }} resizeMode="cover" style={{ width: "100%", height: "100%" }} />}
            </View>
            <View style={{ padding: 12, gap: 8 }}>
                <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
                    <View style={{ width: 56, height: 56 }}>
                        {avatar
                            ? <Image source={{ uri: avatar }} style={{ width: 56, height: 56, borderRadius: 28 }} />
                            : <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(128,128,128,0.4)" }} />}
                        {decoration && <Image
                            source={{ uri: `https://cdn.discordapp.com/avatar-decoration-presets/${decoration}.png?size=160&passthrough=true` }}
                            style={{ position: "absolute", left: -6, top: -6, width: 68, height: 68 }}
                        />}
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text variant="text-lg/bold" numberOfLines={1}>{profile.label}</Text>
                        <Text variant="text-sm/medium" color="text-muted" numberOfLines={1}>
                            {[profile.name, profile.pronouns].filter(Boolean).join(" · ") || (profile.kind === "server" ? "No nickname" : "No display name")}
                        </Text>
                        <Text variant="text-xs/medium" color="text-muted" numberOfLines={2}>{note}</Text>
                    </View>
                </View>
                {!!status && !!(status.text || status.emojiName) && <Text variant="text-sm/medium" numberOfLines={1}>
                    {[status.emojiId === "0" ? status.emojiName : status.emojiName && `:${status.emojiName}:`, status.text].filter(Boolean).join(" ")}
                </Text>}
                {!!profile.bio && <Text variant="text-sm/normal" numberOfLines={3}>{profile.bio}</Text>}
                {chips.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{chips.map(c => <Chip key={c} text={c} />)}</View>}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>{children}</View>
            </View>
        </View>
    );
}

const Half = ({ children }: { children: any; }) => <View style={{ flex: 1 }}>{children}</View>;

// ------------------------------------------------------------------ page

function openMore(profile: SavedProfile, navigation: any) {
    const page = (title: string, render: () => any) => navigation.push("BUNNY_CUSTOM_PAGE", { title, render });
    const loadParts = () => page("Choose what to load", () => <PartsPicker profile={profile} onDone={parts => {
        navigation.goBack();
        load(profile, { parts });
    }} />);
    const loadServers = () => page("Load on servers", () => <ServerPicker ticked={profile.guildId && guildName(profile.guildId) ? [profile.guildId] : []} onDone={guildIds => {
        navigation.goBack();
        load(profile, { guildIds });
    }} />);
    openAlert("deltacord-profile-more", <AlertModal
        title={profile.label}
        content={`Saved ${when(profile.savedAt)}.`}
        actions={<AlertActions>
            <AlertActionButton text="Choose what to load" variant="primary" onPress={loadParts} />
            {profile.kind === "server" && <AlertActionButton text="Load on other servers" variant="secondary" onPress={loadServers} />}
            <AlertActionButton
                text="Save my current profile over it"
                variant="secondary"
                onPress={next(() => openAlert("deltacord-profile-over", <AlertModal
                    title={`Replace "${profile.label}"?`}
                    content="What's saved in it now is replaced with your profile as it is."
                    actions={<AlertActions>
                        <AlertActionButton text="Replace it" variant="primary" onPress={() => save(profile.kind, profile.label, profile.guildId, profile.id)} />
                        <AlertActionButton text="Cancel" variant="secondary" />
                    </AlertActions>}
                />))}
            />
            <AlertActionButton
                text="Rename"
                variant="secondary"
                onPress={next(() => askName("Rename profile", profile.label, "Rename", name => void renameProfile(profile.id, name)))}
            />
            <AlertActionButton
                text="Organize or export"
                variant="secondary"
                onPress={next(() => openAlert("deltacord-profile-organize", <AlertModal
                    title={profile.label}
                    actions={<AlertActions>
                        <AlertActionButton text="Move up" variant="secondary" onPress={() => void moveProfile(profile.id, -1)} />
                        <AlertActionButton text="Move down" variant="secondary" onPress={() => void moveProfile(profile.id, 1)} />
                        <AlertActionButton text="Duplicate" variant="secondary" onPress={() => void duplicateProfile(profile, `${profile.label} copy`)} />
                        <AlertActionButton text="Export to a file" variant="secondary" onPress={() => runExport([profile])} />
                        <AlertActionButton text="Cancel" variant="secondary" />
                    </AlertActions>}
                />))}
            />
            <AlertActionButton
                text="Delete"
                variant="destructive"
                onPress={next(() => openAlert("deltacord-profile-delete", <AlertModal
                    title={`Delete "${profile.label}"?`}
                    content="Only the saved copy is deleted; your Discord profile stays as it is."
                    actions={<AlertActions>
                        <AlertActionButton text="Delete" variant="destructive" onPress={() => void deleteProfile(profile.id)} />
                        <AlertActionButton text="Cancel" variant="secondary" />
                    </AlertActions>}
                />))}
            />
            <AlertActionButton text="Cancel" variant="secondary" />
        </AlertActions>}
    />);
}

function runExport(profiles: SavedProfile[]) {
    void withWork("Making the file…", async () => {
        if (await exportProfiles(profiles)) showToast(`Exported ${profiles.length} profile${profiles.length === 1 ? "" : "s"}`, findAssetId("CheckmarkLargeIcon"));
    });
}

function runImport(read: () => Promise<string | null>) {
    void withWork("Importing…", async () => {
        const text = await read();
        if (!text) return;
        const { count, problems } = await importProfiles(text);
        if (problems.length) say("imported", `Imported ${count}`, problems.join("\n"));
        else showToast(`Imported ${count} profile${count === 1 ? "" : "s"}`, findAssetId("CheckmarkLargeIcon"));
    });
}

export default function ProfilesPage() {
    useProxy(extrasSettings);
    const navigation = NavigationNative.useNavigation();
    const [tab, setTab] = useState<Tab>("main");
    const [query, setQuery] = useState("");
    const [profiles, setProfiles] = useState<SavedProfile[]>([]);
    const [history, setHistory] = useState<HistoryEntry[]>([]);

    useEffect(() => {
        const refresh = () => {
            void listProfiles().then(p => setProfiles([...p])).catch(() => setProfiles([]));
            void listHistory().then(h => setHistory([...h])).catch(() => setHistory([]));
        };
        refresh();
        return onProfilesChanged(refresh);
    }, []);

    const ofKind = (kind: Kind) => profiles.filter(p => p.kind === kind);
    const q = query.trim().toLowerCase();
    const shown = tab === "undo" ? [] : ofKind(tab).filter(p => !q || `${p.label} ${p.name ?? ""} ${p.guildName ?? ""}`.toLowerCase().includes(q));
    const whereNote = (p: SavedProfile) => p.kind === "server" ? (p.guildId && guildName(p.guildId)) ?? p.guildName ?? "A server" : `Saved ${when(p.savedAt)}`;

    const saveMain = () => askName(
        "Save your profile",
        `Profile ${ofKind("main").length + 1}`,
        "Save",
        name => save("main", name),
        "Saves everything on your profile as it is now, with its pictures and your status.",
    );

    const saveServer = () => navigation.push("BUNNY_CUSTOM_PAGE", {
        title: "Pick a server",
        render: () => <ServerPicker onPick={guildId => {
            navigation.goBack();
            const name = guildName(guildId) ?? "this server";
            setTimeout(() => askName("Save server profile", name, "Save", label => save("server", label, guildId), `Saves your profile in ${name} as it is now.`), 350);
        }} />,
    });

    return (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }} keyboardShouldPersistTaps="handled">
            <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={16}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                    {([["main", `Main (${ofKind("main").length})`], ["server", `Servers (${ofKind("server").length})`], ["undo", `Undo (${history.length})`]] as [Tab, string][])
                        .map(([t, label]) => <Half key={t}><Button size="sm" text={label} variant={t === tab ? "primary" : "secondary"} onPress={() => setTab(t)} /></Half>)}
                </View>

                {tab !== "undo" && <Button
                    text={tab === "main" ? "Save my current profile" : "Save a server profile"}
                    onPress={tab === "main" ? saveMain : saveServer}
                />}
                {tab !== "undo" && ofKind(tab).length > 4 && <TextInput size="md" isClearable value={query} onChange={setQuery} placeholder="Search profiles" />}

                {shown.map(p => <ProfileCard key={p.id} profile={p} note={whereNote(p)}>
                    <Half><Button size="sm" text="Load" onPress={() => load(p)} /></Half>
                    <Half><Button size="sm" variant="secondary" text="More" onPress={() => openMore(p, navigation)} /></Half>
                </ProfileCard>)}
                {tab !== "undo" && !shown.length && <Text variant="text-sm/medium" color="text-muted">
                    {q ? "No saved profiles match." : tab === "main"
                        ? "No saved profiles yet. Save your current one to start."
                        : "No server profiles yet. A server profile keeps how you look in one server, and you can put it on others too."}
                </Text>}

                {tab === "undo" && <Text variant="text-sm/medium" color="text-muted">
                    {history.length
                        ? "What each load replaced, newest first. The last 5 are kept."
                        : "Nothing to undo yet. Before each load, Deltacord keeps a copy of what it replaces here."}
                </Text>}
                {tab === "undo" && history.map(h => <ProfileCard
                    key={h.id}
                    profile={h.profile}
                    note={`${when(h.at)}${h.profile.guildName ? ` · ${h.profile.guildName}` : ""} · ${partNames(partsIn(h.profile, h.profile.kind), h.profile.kind)}`}
                >
                    <Half><Button size="sm" text="Put back" onPress={() => undo(h)} /></Half>
                    <Half><Button size="sm" variant="secondary" text="Keep it" onPress={() => askName("Keep as a profile", h.profile.label, "Keep", label => {
                        void withWork("Saving profile…", async () => {
                            // Under its own id: its pictures are deleted along with the safety copy.
                            const pictures = { avatar: await readPicture(h.profile.id, "avatar"), banner: await readPicture(h.profile.id, "banner") };
                            await putProfile({ ...h.profile, id: `${h.profile.id}k${Date.now().toString(36)}`, label }, pictures);
                            showToast(`★ Saved "${label}"`, findAssetId("StarIcon"));
                        });
                    }, "It holds only the parts that load replaced.")} /></Half>
                </ProfileCard>)}

                <TableRowGroup title="Move profiles">
                    <TableRow
                        label="Export all"
                        subLabel="One file with every saved profile and its pictures. Deltacord on PC opens it too."
                        icon={icon("ShareIcon")}
                        disabled={!profiles.length}
                        onPress={() => profiles.length && runExport(profiles)}
                    />
                    <TableRow
                        label="Import from a file"
                        subLabel="A .deltaprofiles file from your PC or another phone."
                        icon={icon("DownloadIcon")}
                        onPress={() => runImport(pickProfilesFile)}
                    />
                    <TableRow
                        label="Import copied text"
                        subLabel="If the profiles were shared as text, copy it first."
                        icon={icon("CopyIcon")}
                        onPress={() => runImport(() => clipboard.getString())}
                    />
                </TableRowGroup>

                <TableRowGroup title="Sound">
                    <TableSwitchRow
                        label="Play the save sound"
                        subLabel="When you save a profile. You can pick your own sound in Deltacord > Extras."
                        icon={icon("BellIcon")}
                        value={getExtras().profileSaveSound}
                        onValueChange={(v: boolean) => (extrasSettings.profileSaveSound = v)}
                    />
                </TableRowGroup>

                <Text variant="text-xs/medium" color="text-muted">
                    Loading only changes what's different, and tells you if Discord refused anything. Some parts need Nitro, or have
                    to be in your collection. Discord also limits how often you can change your avatar.
                </Text>
            </Stack>
        </ScrollView>
    );
}
