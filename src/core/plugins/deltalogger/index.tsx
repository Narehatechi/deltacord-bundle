import { useProxy } from "@core/vendetta/storage";
import { pluginSettings } from "@lib/addons/plugins";
import { awaitStorage } from "@lib/api/storage";
import { findAssetId } from "@lib/api/assets";
import { openAlert } from "@lib/ui/alerts";
import { showToast } from "@lib/ui/toasts";
import { clipboard, NavigationNative } from "@metro/common";
import { findByStoreNameLazy } from "@metro/wrappers";
import { AlertActionButton, AlertActions, AlertModal, Stack, TableRow, TableRowGroup, TableSwitchRow } from "@metro/common/components";
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";

import { announceSave } from "@core/deltacord/extras";
import { startingInSafeMode } from "@core/deltacord/safeModeGate";

import { defineCorePlugin } from "..";
import { exportLogsJson, exportLogsText } from "./browser";
import { clearEvents, EVENT_KINDS, eventOn, events, eventStats, setEventOn } from "./events";
import DeltaloggerHub from "./hub";
import { BROWSER_STYLES } from "./look";
import { clearMedia, mediaStats, PICTURE_DAYS_CHOICES, PICTURE_SCOPES, PICTURE_SIZE_CHOICES, PICTURE_STORAGE_CHOICES, storageUsed } from "./media";
import { clearAllLogs, interceptMessages, stats } from "./logger";
import { menuStatus, patchMessageMenu } from "./menu";
import { patchRows, rowManagerFound, rowsStyledCount } from "./rows";
import { counts, DELETED_COLORS, getSettings, KEEP_DAYS_CHOICES, loadLogs, MAX_LOGS_CHOICES, saveNow, setIgnored, Settings, settingsStore } from "./store";

const PLUGIN_ID = "deltacord.messagelogger";
let cleanups: (() => void)[] = [];
let running = false;
export const isLoggerRunning = () => running;

function startLogger() {
    if (running) return;
    running = true;
    // Listen right away so nothing is missed, and merge saved logs in as soon as they're read.
    cleanups.push(interceptMessages());
    cleanups.push(patchRows());
    try {
        cleanups.push(require("./events").startEvents());
        require("./media").loadMedia();
    } catch (e) {
        console.error("[Deltalogger] The event log couldn't start", e);
    }
    try {
        cleanups.push(patchMessageMenu());
    } catch (e) {
        console.error("[Deltalogger] Long-press rows are off", e);
    }
    loadLogs();
}

/**
 * Called at the very start of Deltacord's startup. Core plugins normally start only after
 * plugin repositories are refreshed over the network, which can be after Discord has already
 * opened the last channel, and its deleted messages wouldn't be restored.
 */
export async function startMessageLoggerEarly() {
    try {
        // Safe Mode leaves Deltacord's own plugins off too.
        if (await startingInSafeMode()) return;
        await awaitStorage(pluginSettings);
        if (pluginSettings[PLUGIN_ID]?.enabled === false) return;
        startLogger();
    } catch (e) {
        console.error("[Deltalogger] Early start failed; it will start with the other plugins", e);
    }
}

/** Icon if this Discord build has it, otherwise none (a missing asset shouldn't break the screen). */
function icon(name: string, variant?: string) {
    const id = findAssetId(name);
    return id ? <TableRow.Icon source={id} variant={variant} /> : undefined;
}

const ChannelStore = findByStoreNameLazy("ChannelStore");
const GuildStore = findByStoreNameLazy("GuildStore");
const UserStore = findByStoreNameLazy("UserStore");

function nameOf(list: "ignoredUsers" | "ignoredChannels" | "ignoredGuilds", id: string): string {
    try {
        if (list === "ignoredUsers") {
            const u = UserStore.getUser?.(id);
            return u ? (u.globalName ?? u.username) : `User ${id}`;
        }
        if (list === "ignoredGuilds") return GuildStore.getGuild?.(id)?.name ?? `Server ${id}`;
        const c = ChannelStore.getChannel?.(id);
        return c?.name ? `#${c.name}` : `Channel ${id}`;
    } catch {
        return id;
    }
}

const cycle = <T,>(choices: T[], current: T) => choices[(choices.indexOf(current) + 1) % choices.length];

function SettingsComponent() {
    useProxy(settingsStore);
    const settings = getSettings();
    const [now, setNow] = useState(0);
    const navigation = NavigationNative.useNavigation();

    useEffect(() => {
        const timer = setInterval(() => setNow(n => n + 1), 2000);
        return () => clearInterval(timer);
    }, []);
    void now;
    const totals = counts();

    const toggle = (key: keyof Settings) => (value: boolean) => {
        (settingsStore as any)[key] = value;
        announceSave();
        if (key === "persist" && value) saveNow();
        // How kept messages look changes in the open chat right away.
        require("@core/deltacord/refresh").refreshChat();
    };
    const switchRow = (key: keyof Settings, label: string, subLabel: string | undefined, iconName: string) => (
        <TableSwitchRow
            label={label}
            subLabel={subLabel}
            icon={icon(iconName)}
            value={settings[key] as boolean}
            onValueChange={toggle(key)}
        />
    );

    const status = !running
        ? "Off"
        : stats.events === 0
            ? "Not receiving messages yet. If this stays, restart Discord."
            : `Working. This session: ${stats.deletesKept} of ${stats.deletesSeen} deletes kept, ${stats.editsLogged} edits logged${stats.ghostPings ? `, ${stats.ghostPings} ghost pings` : ""}${stats.purges ? `, ${stats.purges} purges` : ""}.`;
    const colors = Object.keys(DELETED_COLORS);
    const refreshChat = () => require("@core/deltacord/refresh").refreshChat();
    const ignored = (["ignoredUsers", "ignoredChannels", "ignoredGuilds"] as const)
        .flatMap(list => (settings[list] ?? []).map(id => ({ list, id })));

    return (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }}>
            <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={24}>
                <TableRowGroup title="Status">
                    <TableRow label="Deltalogger" subLabel={status} icon={icon(running && stats.events ? "CheckmarkLargeIcon" : "CircleInformationIcon-primary")} />
                    <TableRow
                        label="Marking in chat"
                        subLabel={rowManagerFound()
                            ? `Colours and labels (${rowsStyledCount()} shown this session)`
                            : "Notes under the message text (Discord's chat can't be coloured in this version)"}
                        icon={icon("PaintPaletteIcon")}
                    />
                </TableRowGroup>
                <TableRowGroup>
                    <TableRow
                        arrow
                        label="Open the log"
                        subLabel={`${totals.deleted} deleted · ${totals.edited} edited · ${events.length} events · ${storageUsed().deleted} pictures. Messages, events, pictures, people and numbers.`}
                        icon={icon("MagnifyingGlassIcon")}
                        onPress={() => navigation.push("BUNNY_CUSTOM_PAGE", {
                            title: "Deltalogger",
                            render: () => <DeltaloggerHub />,
                        })}
                    />
                    <TableRow
                        label="Look"
                        subLabel={`${(BROWSER_STYLES.find(b => b.value === (settings.browserStyle ?? "classic")) ?? BROWSER_STYLES[0]).about}. Tap to change.`}
                        icon={icon("PaintPaletteIcon")}
                        trailing={<TableRow.TrailingText text={(BROWSER_STYLES.find(b => b.value === (settings.browserStyle ?? "classic")) ?? BROWSER_STYLES[0]).label} />}
                        onPress={() => {
                            settingsStore.browserStyle = cycle(BROWSER_STYLES.map(b => b.value), settings.browserStyle ?? "classic");
                            announceSave();
                        }}
                    />
                </TableRowGroup>
                <TableRowGroup title="Logging">
                    {switchRow("logDeletes", "Keep deleted messages", "Deleted messages stay in the chat, marked (deleted).", "TrashIcon")}
                    {switchRow("logEdits", "Keep edit history", "Remembers what messages said before they were edited.", "PencilIcon")}
                    {switchRow("ghostPings", "Ghost ping alerts", "Tells you when someone pings you and deletes it, and keeps that message.", "AtIcon")}
                    {switchRow("ghostEveryone", "Count @everyone and role pings", "A deleted @everyone, @here or ping of one of your roles is a ghost ping too.", "AtIcon")}
                    {switchRow("toastDeletes", "Tell me about deletes", "A small message when something is deleted in the chat you're looking at.", "BellIcon")}
                    {switchRow("purgeAlerts", "Tell me about purges", "A small message when three or more messages are deleted at once, anywhere.", "BellIcon")}
                </TableRowGroup>
                <TableRowGroup title="In the chat">
                    {switchRow("redText", "Colour deleted messages", "Off: they keep their normal colour and only get a label.", "PaintPaletteIcon")}
                    <TableRow
                        label="Deleted colour"
                        subLabel="Tap to change."
                        icon={icon("PaintPaletteIcon")}
                        trailing={<TableRow.TrailingText text={(DELETED_COLORS[settings.deletedColor] ?? DELETED_COLORS.red).label} />}
                        onPress={() => {
                            settingsStore.deletedColor = cycle(colors, colors.includes(settings.deletedColor) ? settings.deletedColor : "red");
                            announceSave();
                            refreshChat();
                        }}
                    />
                    {switchRow("showDeleteTime", "Show when it was deleted", "\"deleted 3:04 PM\" instead of \"deleted\".", "ClockIcon")}
                    {switchRow("showLifetime", "Show how long it lasted", "\"lasted 12s\" on messages deleted within the hour.", "ClockIcon")}
                    {switchRow("showEditsInChat", "Show edit history in the chat", "Earlier versions show with the message.", "HistoryIcon")}
                    {switchRow("highlightChanges", "Highlight what changed", "In earlier versions, the words an edit took out stand out.", "PencilIcon")}
                    {switchRow("menu", "Long-press options", menuStatus.found ? "Long-press a logged message for its details, or to forget it." : "Discord's menu couldn't be found in this version.", "MoreHorizontalIcon")}
                </TableRowGroup>
                <TableRowGroup title="What to log">
                    {switchRow("onlyDMs", "Only DMs", "Skip servers; log direct messages and group chats.", "ChatIcon")}
                    {switchRow("ignoreMuted", "Skip muted channels", undefined, "BellSlashIcon")}
                    {switchRow("ignoreSelf", "Skip my own messages", "When you delete your own message, it really goes away.", "UserIcon")}
                    {switchRow("ignoreBots", "Skip bots", undefined, "RobotIcon")}
                </TableRowGroup>
                <TableRowGroup title={`Ignored (${ignored.length})`}>
                    {ignored.length === 0
                        ? <TableRow label="Nothing ignored" subLabel="In the deleted messages browser, open a message to ignore its person, channel or server." />
                        : ignored.map(({ list, id }) => (
                            <TableRow
                                key={`${list}:${id}`}
                                label={nameOf(list, id)}
                                subLabel={list === "ignoredUsers" ? "Person · tap to stop ignoring" : list === "ignoredGuilds" ? "Server · tap to stop ignoring" : "Channel · tap to stop ignoring"}
                                icon={icon("XSmallIcon")}
                                onPress={() => {
                                    setIgnored(list, id, false);
                                    announceSave();
                                }}
                            />
                        ))}
                </TableRowGroup>
                {[...new Set(EVENT_KINDS.map(k => k.group))].map(group => (
                    <TableRowGroup key={group} title={`Events: ${group}`}>
                        {EVENT_KINDS.filter(k => k.group === group).map(k => (
                            <TableSwitchRow
                                key={k.kind}
                                label={k.label}
                                subLabel={k.about}
                                value={eventOn(k.kind)}
                                onValueChange={(v: boolean) => {
                                    setEventOn(k.kind, v);
                                    announceSave();
                                }}
                            />
                        ))}
                        {EVENT_KINDS.filter(k => k.group === group && eventOn(k.kind)).map(k => (
                            <TableSwitchRow
                                key={`toast-${k.kind}`}
                                label={`Pop-up for ${k.label.toLowerCase()}`}
                                value={!!settings.eventToasts?.[k.kind]}
                                onValueChange={(v: boolean) => {
                                    settingsStore.eventToasts = { ...(settings.eventToasts ?? {}), [k.kind]: v };
                                    announceSave();
                                }}
                            />
                        ))}
                        {group === "Voice" && (
                            <TableRow
                                label="Which calls"
                                subLabel="Tap to change."
                                trailing={<TableRow.TrailingText text={(settings.voiceScope ?? "mine") === "all" ? "Every voice channel" : "Calls I'm in"} />}
                                onPress={() => {
                                    settingsStore.voiceScope = (settings.voiceScope ?? "mine") === "all" ? "mine" : "all";
                                    announceSave();
                                }}
                            />
                        )}
                    </TableRowGroup>
                ))}
                <TableRowGroup title="Events">
                    <TableRow label="Status" subLabel={eventStats.error ? `Problem: ${eventStats.error}` : `${events.length} kept · ${eventStats.logged} this session`} icon={icon("CircleInformationIcon-primary")} />
                    <TableRow
                        label="Keep at most"
                        subLabel="Tap to change. The oldest go first."
                        icon={icon("ListBulletsIcon")}
                        trailing={<TableRow.TrailingText text={`${settings.maxEvents ?? 5000} events`} />}
                        onPress={() => {
                            settingsStore.maxEvents = cycle([1000, 5000, 20000], settings.maxEvents ?? 5000);
                            announceSave();
                        }}
                    />
                    <TableRow label="Clear events" variant="danger" icon={icon("TrashIcon", "danger")} onPress={() => {
                        clearEvents();
                        setNow(n => n + 1);
                        showToast("Events cleared", findAssetId("TrashIcon"));
                    }} />
                </TableRowGroup>
                <TableRowGroup title="Deleted pictures">
                    {switchRow("keepPictures", "Keep pictures", "Saves pictures as they arrive, so deleted ones still show in the chat and the log.", "ImageIcon")}
                    {settings.keepPictures && <>
                        <TableRow
                            label="Keep from"
                            subLabel={`${(PICTURE_SCOPES.find(p => p.value === (settings.pictureScope ?? "viewing")) ?? PICTURE_SCOPES[0]).about}. Tap to change.`}
                            trailing={<TableRow.TrailingText text={(PICTURE_SCOPES.find(p => p.value === (settings.pictureScope ?? "viewing")) ?? PICTURE_SCOPES[0]).label} />}
                            onPress={() => {
                                settingsStore.pictureScope = cycle(PICTURE_SCOPES.map(p => p.value), settings.pictureScope ?? "viewing");
                                announceSave();
                            }}
                        />
                        {switchRow("keepVideos", "Videos too", undefined, "VideoIcon")}
                        {switchRow("keepFiles", "Other files too", undefined, "AttachmentIcon")}
                        <TableRow label="Biggest file" subLabel="Tap to change." trailing={<TableRow.TrailingText text={`${settings.pictureMaxMB} MB`} />} onPress={() => {
                            settingsStore.pictureMaxMB = cycle(PICTURE_SIZE_CHOICES, settings.pictureMaxMB);
                            announceSave();
                        }} />
                        <TableRow label="Space to use" subLabel={`Using ${(storageUsed().bytes / 1048576).toFixed(1)} MB for ${storageUsed().files} files. Tap to change.`} trailing={<TableRow.TrailingText text={`${settings.pictureStorageMB} MB`} />} onPress={() => {
                            settingsStore.pictureStorageMB = cycle(PICTURE_STORAGE_CHOICES, settings.pictureStorageMB);
                            announceSave();
                        }} />
                        <TableRow label="Clear undeleted after" subLabel="Pictures of messages that were never deleted. Tap to change." trailing={<TableRow.TrailingText text={`${settings.pictureCacheDays} days`} />} onPress={() => {
                            settingsStore.pictureCacheDays = cycle(PICTURE_DAYS_CHOICES, settings.pictureCacheDays);
                            announceSave();
                        }} />
                        {mediaStats.error ? <TableRow label="Last problem" subLabel={mediaStats.error} icon={icon("CircleInformationIcon-primary")} /> : null}
                        <TableRow label="Delete kept pictures" variant="danger" icon={icon("TrashIcon", "danger")} onPress={() => {
                            clearMedia();
                            setNow(n => n + 1);
                            showToast("Kept pictures deleted", findAssetId("TrashIcon"));
                        }} />
                    </>}
                </TableRowGroup>
                <TableRowGroup title="Saved logs">
                    {switchRow("persist", "Remember after restart", "Saves logs on your device and shows deleted messages again when you reopen a channel.", "DownloadIcon")}
                    <TableRow
                        label="Keep at most"
                        subLabel="Tap to change. The oldest are forgotten first."
                        icon={icon("ListBulletsIcon")}
                        trailing={<TableRow.TrailingText text={`${settings.maxLogs} messages`} />}
                        onPress={() => {
                            settingsStore.maxLogs = cycle(MAX_LOGS_CHOICES, settings.maxLogs);
                            announceSave();
                        }}
                    />
                    <TableRow
                        label="Forget after"
                        subLabel="Tap to change."
                        icon={icon("ClockIcon")}
                        trailing={<TableRow.TrailingText text={settings.keepDays ? `${settings.keepDays} days` : "Never"} />}
                        onPress={() => {
                            settingsStore.keepDays = cycle(KEEP_DAYS_CHOICES, settings.keepDays);
                            announceSave();
                            saveNow();
                        }}
                    />
                    <TableRow
                        label="Copy everything as text"
                        subLabel="All kept messages, newest first, to paste or save."
                        icon={icon("CopyIcon")}
                        onPress={() => {
                            clipboard.setString(exportLogsText());
                            showToast("Deltalogger's logs copied", findAssetId("CopyIcon"));
                        }}
                    />
                    <TableRow
                        label="Copy everything as data"
                        subLabel="The same, as JSON with ids, times and file links."
                        icon={icon("CopyIcon")}
                        onPress={() => {
                            clipboard.setString(exportLogsJson());
                            showToast("Deltalogger's logs copied as data", findAssetId("CopyIcon"));
                        }}
                    />
                    <TableRow
                        label="Clear all logs"
                        variant="danger"
                        icon={icon("TrashIcon", "danger")}
                        onPress={() => openAlert(
                            "deltacord-clear-message-logs",
                            <AlertModal
                                title="Clear all logs?"
                                content="Deleted messages disappear from your chats and edit history is forgotten. This can't be undone."
                                actions={<AlertActions>
                                    <AlertActionButton
                                        text="Clear"
                                        variant="destructive"
                                        onPress={() => {
                                            clearAllLogs();
                                            saveNow();
                                            setNow(n => n + 1);
                                            showToast("Deltalogger's logs cleared", findAssetId("TrashIcon"));
                                        }}
                                    />
                                    <AlertActionButton text="Cancel" variant="secondary" />
                                </AlertActions>}
                            />
                        )}
                    />
                </TableRowGroup>
            </Stack>
        </ScrollView>
    );
}

export default defineCorePlugin({
    manifest: {
        id: PLUGIN_ID,
        name: "Deltalogger",
        version: "4.0.0",
        description: "Keeps deleted messages, pictures and edit history, logs server, voice, reaction, pin, name and avatar events, and lets you browse it all in Classic or Deltarune style.",
        authors: [{ name: "Deltacord" }],
    },
    start() {
        startLogger();
    },
    stop() {
        for (const cleanup of cleanups) cleanup();
        cleanups = [];
        running = false;
        if (getSettings().persist) saveNow();
    },
    SettingsComponent,
});
