import { Swatch, SWATCHES } from "@core/ui/settings/pages/Themes/ThemeEditor";
import { useProxy } from "@core/vendetta/storage";
import { showToast } from "@lib/ui/toasts";
import { url } from "@metro/common";
import { Button, Stack, TableRowGroup, TableSwitchRow, Text, TextInput } from "@metro/common/components";
import { findByStoreNameLazy } from "@metro/wrappers";
import { useState } from "react";
import { Image, Pressable, ScrollView, View } from "react-native";

import { cleanFlair, DECORATIONS, decorationUrl, Flair, flairSettings, flairStatus, publishUrl, refreshFlairList, resumeFlair } from "./flair";

const UserStore = findByStoreNameLazy("UserStore");

/** Your next message, drawn with your flair. */
function Preview({ f }: { f: Flair; }) {
    const me = UserStore.getCurrentUser?.();
    const avatar = (() => {
        try {
            const u = me?.getAvatarURL?.(undefined, 128, false);
            return typeof u === "string" ? u : u?.uri;
        } catch {
            return undefined;
        }
    })();
    const name = String(me?.globalName || me?.username || "You");
    const [c1, c2] = f.name ?? [];
    return <View style={{ flexDirection: "row", gap: 12, padding: 14, borderRadius: 12, backgroundColor: "rgba(128,128,128,0.12)" }}>
        <View style={{ width: 48, height: 48 }}>
            {avatar
                ? <Image source={{ uri: avatar }} style={{ width: 40, height: 40, borderRadius: 20, margin: 4 }} />
                : <View style={{ width: 40, height: 40, borderRadius: 20, margin: 4, backgroundColor: "#7b5cf5" }} />}
            {f.decoration && <Image source={{ uri: decorationUrl(f.decoration) }} style={{ position: "absolute", width: 48, height: 48 }} />}
        </View>
        <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                {c2
                    ? <Text variant="text-md/bold">{[...name].map((ch, i, all) => <Text key={i} variant="text-md/bold" style={{ color: mix(c1, c2, all.length > 1 ? i / (all.length - 1) : 0) }}>{ch}</Text>)}</Text>
                    : <Text variant="text-md/bold" style={c1 ? { color: c1 } : undefined}>{name}</Text>}
                {f.tag && <View style={{ backgroundColor: f.tag.bg, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                    <Text variant="text-xs/bold" style={{ color: f.tag.fg }}>{f.tag.text}</Text>
                </View>}
                <Text variant="text-xs/medium" color="text-muted">Today at 8:45</Text>
            </View>
            <Text variant="text-md/medium">look at my flair &gt;:3</Text>
        </View>
    </View>;
}

function mix(a: string, b: string, t: number) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

function ColorPicker({ value, onChange }: { value?: string; onChange: (v: string) => void; }) {
    return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {SWATCHES.map(c => <Swatch key={c} color={c} size={26} selected={!!value && c.toLowerCase() === value.toLowerCase()} onPress={() => onChange(c.toUpperCase())} />)}
    </View>;
}

export default function FlairPage() {
    useProxy(flairSettings);
    const mine: Flair = flairSettings.mine ?? {};
    const [editing, setEditing] = useState<"name1" | "name2" | "tagBg" | "tagFg" | null>(null);
    const save = (next: Flair) => void (flairSettings.mine = next);
    const name = mine.name ?? [];

    return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }}>
        <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={20}>
            {flairSettings.paused && <View style={{ padding: 12, borderRadius: 12, backgroundColor: "rgba(255,80,80,0.15)", gap: 8 }}>
                <Text variant="text-md/bold">Flair is paused</Text>
                <Text variant="text-sm/medium">Discord closed right after starting while flair was on, so flair paused itself to let Discord open. Your flair is kept. Turn it back on to try again; if Discord closes again, it pauses again by itself.</Text>
                <Button size="sm" variant="primary" text="Turn flair back on (after restart)" onPress={() => {
                    resumeFlair();
                    showToast("Flair comes back next time Discord starts");
                }} />
            </View>}
            <Preview f={cleanFlair(mine) ?? {}} />
            <Text variant="text-sm/medium" color="text-muted">
                Your flair shows on your messages straight away on your screen. Publish it so every friend who uses Deltacord sees it too.
            </Text>

            <TableRowGroup title="Name colour">
                <View style={{ padding: 12, gap: 10 }}>
                    <Stack direction="horizontal" spacing={8}>
                        <Button size="sm" variant={editing === "name1" ? "primary" : "secondary"} text={name[0] ? `Colour ${name[0]}` : "Pick a colour"} onPress={() => setEditing(editing === "name1" ? null : "name1")} />
                        <Button size="sm" variant={editing === "name2" ? "primary" : "secondary"} text={name[1] ? `Fade to ${name[1]}` : "Add a gradient"} onPress={() => setEditing(editing === "name2" ? null : "name2")} />
                        {name.length > 0 && <Button size="sm" variant="secondary" text="None" onPress={() => save({ ...mine, name: undefined })} />}
                    </Stack>
                    {editing === "name1" && <ColorPicker value={name[0]} onChange={c => save({ ...mine, name: [c, ...name.slice(1)] })} />}
                    {editing === "name2" && <ColorPicker value={name[1]} onChange={c => save({ ...mine, name: [name[0] ?? "#FFFFFF", c] })} />}
                </View>
                <Text variant="text-xs/medium" color="text-muted" style={{ paddingHorizontal: 12, paddingBottom: 12 }}>Chat shows your first colour; the gradient shows in this preview only for now.</Text>
            </TableRowGroup>

            <TableRowGroup title="Tag">
                <View style={{ padding: 12, gap: 10 }}>
                    <TextInput
                        size="md"
                        value={mine.tag?.text ?? ""}
                        placeholder="Up to 12 letters, like DELTA or ★ RALS"
                        maxLength={12}
                        onChange={(v: string) => save({ ...mine, tag: v.trim() ? { text: v, bg: mine.tag?.bg ?? "#FFFFFF", fg: mine.tag?.fg ?? "#000000" } : undefined })}
                    />
                    {mine.tag && <Stack direction="horizontal" spacing={8}>
                        <Button size="sm" variant={editing === "tagBg" ? "primary" : "secondary"} text="Tag colour" onPress={() => setEditing(editing === "tagBg" ? null : "tagBg")} />
                        <Button size="sm" variant={editing === "tagFg" ? "primary" : "secondary"} text="Text colour" onPress={() => setEditing(editing === "tagFg" ? null : "tagFg")} />
                    </Stack>}
                    {editing === "tagBg" && mine.tag && <ColorPicker value={mine.tag.bg} onChange={c => save({ ...mine, tag: { ...mine.tag!, bg: c } })} />}
                    {editing === "tagFg" && mine.tag && <ColorPicker value={mine.tag.fg} onChange={c => save({ ...mine, tag: { ...mine.tag!, fg: c } })} />}
                    <Text variant="text-xs/medium" color="text-muted">Shows next to your name like Discord's BOT tag. Bots keep their own.</Text>
                </View>
            </TableRowGroup>

            <TableRowGroup title="Avatar decoration">
                <View style={{ padding: 12, flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                    <Pressable onPress={() => save({ ...mine, decoration: undefined })} style={{ alignItems: "center", width: 72 }}>
                        <View style={{ width: 60, height: 60, borderRadius: 30, borderWidth: 2, borderColor: !mine.decoration ? "#ffffff" : "rgba(128,128,128,0.4)" }} />
                        <Text variant="text-xs/medium">None</Text>
                    </Pressable>
                    {DECORATIONS.map(d => <Pressable key={d.id} onPress={() => save({ ...mine, decoration: d.id })} style={{ alignItems: "center", width: 72 }}>
                        <View style={{ width: 60, height: 60, borderRadius: 10, backgroundColor: mine.decoration === d.id ? "rgba(255,255,255,0.15)" : "transparent" }}>
                            <View style={{ position: "absolute", left: 11, top: 11, width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(128,128,128,0.5)" }} />
                            <Image source={{ uri: decorationUrl(d.id) }} style={{ width: 60, height: 60 }} />
                        </View>
                        <Text variant="text-xs/medium">{d.name}</Text>
                    </Pressable>)}
                </View>
            </TableRowGroup>

            <Stack spacing={8}>
                <Button size="lg" variant="primary" text="Publish so friends see it" onPress={() => {
                    if (!cleanFlair(mine)) return showToast("Pick something for your flair first");
                    url.openURL(publishUrl());
                }} />
                <Text variant="text-xs/medium" color="text-muted">
                    Opens GitHub with your flair filled in (you need a GitHub account). Once it's added to the list, every Deltacord user sees it, within a few hours.
                </Text>
            </Stack>

            <TableRowGroup title="Your messages">
                <TableSwitchRow
                    label="Highlight my messages"
                    subLabel="A soft band in your name colour on your own messages, so they stand out. Only on your screen."
                    value={!!flairSettings.highlightMine}
                    onValueChange={(v: boolean) => void (flairSettings.highlightMine = v)}
                />
            </TableRowGroup>

            <TableRowGroup title="Other people">
                <TableSwitchRow
                    label="Show other people's flair"
                    subLabel={`${flairStatus.listed} people have flair${flairStatus.error ? ` · couldn't update the list: ${flairStatus.error}` : ""}`}
                    value={flairSettings.showOthers !== false}
                    onValueChange={(v: boolean) => void (flairSettings.showOthers = v)}
                />
            </TableRowGroup>
            <Button size="sm" variant="secondary" text="Check for new flair now" onPress={async () => {
                await refreshFlairList(true);
                showToast(flairStatus.error ? `Couldn't update: ${flairStatus.error}` : `${flairStatus.listed} people have flair`);
            }} />
            <Text variant="text-xs/medium" color="text-muted">Flair only shows in Deltacord. People on regular Discord see your normal name.</Text>
        </Stack>
    </ScrollView>;
}
