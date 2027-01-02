import { useProxy } from "@core/vendetta/storage";
import { findAssetId } from "@lib/api/assets";
import { showToast } from "@lib/ui/toasts";
import { Button, Stack, TableRadioGroup, TableRadioRow, TableRow, TableRowGroup, TableSwitchRow, Text, TextInput } from "@metro/common/components";
import { useState } from "react";
import { Image, PixelRatio, ScrollView, View } from "react-native";

import { announceSave } from "./extras";
import { hasSprites, importSprites, planNextVisit, removeSprites, resizeSprites, VISIT_EVERY, VISIT_SIDES, VISIT_SIZES, visitNow, visitor, visitorStatus } from "./visitor";

const icon = (name: string) => {
    const id = findAssetId(name);
    return id ? <TableRow.Icon source={id} /> : undefined;
};

export default function VisitorPage() {
    useProxy(visitor);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState("");
    const ready = hasSprites();
    const lines = visitor.lines ?? [];
    const frame = visitor.frames?.[0];

    /** Does something slow with the sprites, one at a time, and says so if it fails. */
    const run = async (work: () => Promise<unknown>) => {
        if (busy) return;
        setBusy(true);
        try {
            await work();
        } catch (e: any) {
            showToast(String(e?.message ?? e), findAssetId("CircleXIcon-primary"));
        } finally {
            setBusy(false);
        }
    };
    const come = () => {
        if (!visitNow()) showToast(visitorStatus.mounted ? "Someone is already here" : "Restart Discord first, then try again", findAssetId("CircleInformationIcon-primary"));
    };
    const pick = () => run(async () => {
        if (!await importSprites()) return;
        planNextVisit();
        announceSave();
        come();
    });
    const addLine = () => {
        const line = draft.trim().slice(0, 200);
        if (!line) return;
        visitor.lines = [...lines, line];
        setDraft("");
        announceSave();
    };

    return (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }} keyboardShouldPersistTaps="handled">
            <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={24}>
                <Stack spacing={10}>
                    {frame && <View style={{ alignItems: "center" }}>
                        <Image source={{ uri: frame.uri }} fadeDuration={0} style={{ width: frame.width / PixelRatio.get(), height: frame.height / PixelRatio.get() }} />
                    </View>}
                    <Text variant="text-sm/medium" color="text-muted">
                        {ready
                            ? "She'll slide in now and then to say hello. Pick an answer to talk with her, tap her text to skip ahead, or tap her to send her off early."
                            : "Import Toriel's sprites to start: the Undertale sheet with the purple background (520 × 1236), the fan-made black one (600 × 685), or any one sprite cut out on its own (a PNG). They stay on your phone."}
                    </Text>
                    <Button text={busy ? "Working…" : ready ? "Change sprites" : "Import sprites"} variant={ready ? "secondary" : "primary"} disabled={busy} onPress={pick} />
                    {ready && <Button text="Visit me now" onPress={come} />}
                </Stack>

                <TableRowGroup title="Visits">
                    <TableSwitchRow
                        label="Visits"
                        subLabel="Never while you're typing or in a call."
                        icon={icon("HeartIcon")}
                        value={visitor.enabled !== false}
                        onValueChange={(v: boolean) => {
                            visitor.enabled = v;
                            announceSave();
                        }}
                    />
                    <TableSwitchRow
                        label="Let me answer"
                        subLabel="She waits for you to pick an answer, and says something back. Off: she says one line and goes."
                        icon={icon("ChatIcon")}
                        value={visitor.answers !== false}
                        onValueChange={(v: boolean) => {
                            visitor.answers = v;
                            announceSave();
                        }}
                    />
                    <TableSwitchRow
                        label="Voice"
                        subLabel="Soft blips as she talks (Deltacord's own sound)."
                        icon={icon("VoiceNormalIcon")}
                        value={!!visitor.voice}
                        onValueChange={(v: boolean) => {
                            visitor.voice = v;
                            announceSave();
                        }}
                    />
                </TableRowGroup>

                <TableRadioGroup title="How often" value={visitor.every ?? "sometimes"} onChange={(v: any) => {
                    visitor.every = v;
                    planNextVisit();
                    announceSave();
                }}>
                    {VISIT_EVERY.map(e => <TableRadioRow key={e.value} label={e.label} value={e.value} />)}
                </TableRadioGroup>
                <TableRadioGroup title="Which side" value={visitor.side ?? "right"} onChange={(v: any) => {
                    visitor.side = v;
                    announceSave();
                }}>
                    {VISIT_SIDES.map(s => <TableRadioRow key={s.value} label={s.label} value={s.value} />)}
                </TableRadioGroup>
                <TableRadioGroup title="Size" value={visitor.size ?? "medium"} onChange={(v: any) => run(async () => {
                    visitor.size = v;
                    await resizeSprites();
                    announceSave();
                })}>
                    {VISIT_SIZES.map(s => <TableRadioRow key={s.value} label={s.label} value={s.value} />)}
                </TableRadioGroup>

                <Stack spacing={10}>
                    <TextInput size="md" value={draft} onChange={setDraft} placeholder="Your own greeting ({name} is your name)" isClearable={true} />
                    <Button text="Add greeting" variant="secondary" disabled={!draft.trim()} onPress={addLine} />
                </Stack>
                {lines.length > 0 && <TableRowGroup title="Your greetings">
                    <TableSwitchRow
                        label="Only mine"
                        subLabel="Leave out the ones that come with Deltacord."
                        value={!!visitor.onlyMine}
                        onValueChange={(v: boolean) => {
                            visitor.onlyMine = v;
                            announceSave();
                        }}
                    />
                    {lines.map((line, i) => <TableRow
                        key={`${i}-${line}`}
                        label={line}
                        subLabel="Tap to remove"
                        onPress={() => {
                            visitor.lines = lines.filter((_, j) => j !== i);
                            announceSave();
                        }}
                    />)}
                </TableRowGroup>}

                {ready && <Button text="Remove sprites" variant="destructive" disabled={busy} onPress={() => {
                    removeSprites();
                    announceSave();
                }} />}
            </Stack>
        </ScrollView>
    );
}
