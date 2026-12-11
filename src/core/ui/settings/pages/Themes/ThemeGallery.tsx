/**
 * The theme gallery: themes people made, kept in gallery/themes.json on GitHub as share codes.
 * Each shows as a small chat drawn in its colours; one tap adds it to your themes. Anyone can
 * send theirs in with "Submit your theme", which opens a GitHub issue with the code filled in.
 */
import { saveCustomTheme } from "@lib/addons/themes";
import { customThemes, themeFromCode } from "@lib/addons/themes/custom";
import { findAssetId } from "@lib/api/assets";
import { showToast } from "@lib/ui/toasts";
import { url } from "@metro/common";
import { Button, Stack, Text } from "@metro/common/components";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Preview } from "./ThemeEditor";

const GALLERY = "https://raw.githubusercontent.com/Narehatechi/deltacord-bundle/main/gallery/themes.json";
const SUBMIT = "https://github.com/Narehatechi/deltacord-bundle/issues/new";

interface Entry { name: string; author?: string; description?: string; tags?: string[]; code: string; }

function Chip({ text, on, onPress }: { text: string; on: boolean; onPress: () => void; }) {
    return <Pressable onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: on ? "#ffffff" : "rgba(128,128,128,0.45)", backgroundColor: on ? "rgba(255,255,255,0.12)" : "transparent" }}>
        <Text variant="text-sm/semibold">{text}</Text>
    </Pressable>;
}

export default function ThemeGallery() {
    const [entries, setEntries] = useState<Entry[] | null>(null);
    const [error, setError] = useState("");
    const [tag, setTag] = useState<string | null>(null);
    const [added, setAdded] = useState<Record<string, boolean>>({});

    useEffect(() => {
        fetch(`${GALLERY}?t=${Math.floor(Date.now() / 600_000)}`)
            .then(r => r.ok ? r.json() : Promise.reject(new Error(`GitHub said ${r.status}`)))
            .then(data => setEntries(Array.isArray(data?.themes) ? data.themes : []))
            .catch(e => setError(String(e?.message ?? e)));
    }, []);

    const tags = useMemo(() => [...new Set((entries ?? []).flatMap(e => e.tags ?? []))].sort(), [entries]);
    const shown = (entries ?? []).filter(e => !tag || e.tags?.includes(tag));
    const installedNames = new Set(Object.values(customThemes).map(t => t.name));

    const install = async (entry: Entry) => {
        const theme = themeFromCode(entry.code);
        if (!theme) return showToast("That theme's code is broken", findAssetId("XSmallIcon"));
        if (entry.description) theme.description = `${entry.description}${entry.author ? ` By ${entry.author}.` : ""}`;
        try {
            await saveCustomTheme(theme);
            setAdded(a => ({ ...a, [entry.name]: true }));
            showToast(`★ ${theme.name} added and on`, findAssetId("StarIcon"));
        } catch (e: any) {
            showToast(`Couldn't add it: ${e?.message ?? e}`, findAssetId("XSmallIcon"));
        }
    };

    const submit = () => url.openURL(`${SUBMIT}?title=${encodeURIComponent("Theme for the gallery: ")}&labels=theme&body=${encodeURIComponent("Paste your theme code (Theme editor > Copy share code) below, and say a few words about it.\n\n")}`);

    return <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 48 }}>
        <Text variant="text-sm/medium" color="text-muted">Themes made by the Deltacord crowd. Tap Use this to add one; you can edit it after in the theme editor.</Text>
        {tags.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Chip text="All" on={!tag} onPress={() => setTag(null)} />
            {tags.map(t => <Chip key={t} text={t} on={tag === t} onPress={() => setTag(tag === t ? null : t)} />)}
        </View>}
        {!entries && !error && <Text variant="text-md/medium" color="text-muted">Loading the gallery…</Text>}
        {!!error && <Text variant="text-md/semibold" color="text-danger">{`Couldn't load the gallery (${error}). Check your connection and try again.`}</Text>}
        {shown.map(entry => {
            const theme = themeFromCode(entry.code);
            if (!theme) return null;
            const have = added[entry.name] || installedNames.has(theme.name);
            return <Stack key={entry.name} spacing={8}>
                <Preview p={theme.palette} name={theme.name.toLowerCase().replace(/\s+/g, "-")} />
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View style={{ flex: 1 }}>
                        <Text variant="text-md/bold">{entry.name}</Text>
                        <Text variant="text-xs/medium" color="text-muted">{[entry.description, entry.author && `by ${entry.author}`].filter(Boolean).join(" · ")}</Text>
                    </View>
                    <Button size="sm" variant={have ? "secondary" : "primary"} text={have ? "Added" : "Use this"} onPress={() => install(entry)} />
                </View>
            </Stack>;
        })}
        <Button size="md" variant="secondary" text="Submit your theme" onPress={submit} />
        <Text variant="text-xs/medium" color="text-muted">Submitting opens GitHub with a form for your theme code. Themes picked for the gallery show up here for everyone.</Text>
    </ScrollView>;
}

export function openThemeGallery(navigation: any) {
    navigation.push("BUNNY_CUSTOM_PAGE", { title: "Theme gallery", render: () => <ThemeGallery /> });
}
