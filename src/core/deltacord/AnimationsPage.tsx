import { useProxy } from "@core/vendetta/storage";
import { Stack, TableRadioGroup, TableRadioRow, TableRowGroup, TableSwitchRow, Text } from "@metro/common/components";
import { ScrollView } from "react-native";

import { animations, isOn, saveForModule, transition, TRANSITIONS } from "./animations";

export default function AnimationsPage() {
    useProxy(animations);
    const set = (key: "screens" | "themeFade" | "drift" | "startup") => (v: boolean) => {
        animations[key] = v;
        if (key === "startup") saveForModule();
    };
    return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }}>
        <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={20}>
            <Text variant="text-sm/medium" color="text-muted">
                Smooth movement around Discord and Deltacord. Each one can be turned off on its own.
            </Text>

            <TableRowGroup title="Deltacord">
                <TableSwitchRow
                    label="Deltacord screens"
                    subLabel="Deltacord's pages and the Jukebox fade in and rise into place when they open."
                    value={isOn("screens")}
                    onValueChange={set("screens")}
                />
            </TableRowGroup>

            <TableRadioGroup
                title="Discord's screens"
                value={transition()}
                onChange={(v: any) => void (animations.transitions = v)}
            >
                {TRANSITIONS.map(t => <TableRadioRow key={t.value} label={t.label} subLabel={t.description} value={t.value} />)}
            </TableRadioGroup>
            <Text variant="text-xs/medium" color="text-muted">
                How a screen moves when you open it, like a chat, settings or a profile. Menus and pop-ups keep Discord's own movement. Takes effect on the next screen you open.
            </Text>

            <TableRowGroup title="Themes">
                <TableSwitchRow
                    label="Theme cross-fade"
                    subLabel="Switching themes fades from the old look to the new one instead of snapping."
                    value={isOn("themeFade")}
                    onValueChange={set("themeFade")}
                />
                <TableSwitchRow
                    label="Drifting background"
                    subLabel="A theme's background picture drifts and zooms very slowly, like a slow camera pan."
                    value={isOn("drift")}
                    onValueChange={set("drift")}
                />
            </TableRowGroup>

            <TableRowGroup title="Startup">
                <TableSwitchRow
                    label="Smooth startup"
                    subLabel="The startup animation eases away into Discord instead of just fading. From the next time Discord starts."
                    value={isOn("startup")}
                    onValueChange={set("startup")}
                />
            </TableRowGroup>

            <Text variant="text-xs/medium" color="text-muted">
                Theme cross-fade and Smooth startup need Deltacord module 1.33.0 or newer. Without it, themes switch straight away and startup fades as before.
            </Text>
        </Stack>
    </ScrollView>;
}
