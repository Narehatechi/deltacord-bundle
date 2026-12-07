/**
 * Translate: long-press a message and pick "Translate" to read it in your language.
 * /translate sends your text in another language; /translate-preview shows a translation only to
 * you. Uses Google Translate's free web endpoint, falling back to Lingva. Links, mentions, emoji
 * and code are left untouched, and long text is translated in parts.
 */
import { createMMKVBackend, createStorage, useProxy, wrapSync } from "@core/vendetta/storage";
import { openAlert } from "@lib/ui/alerts";
import { showToast } from "@lib/ui/toasts";
import { clipboard } from "@metro/common";
import { AlertActionButton, AlertActions, AlertModal, Stack, TableRow, TableRowGroup, TableSwitchRow, Text, TextInput } from "@metro/common/components";
import { useState } from "react";
import { ScrollView } from "react-native";

import { defineCorePlugin } from "..";
import { onMessageMenu } from "../messageMenu";
import { all, option, registerCommands, reply } from "../shared";
import { languageCode, nameOf, translate } from "./engine";

const STRING = 3;

const store = wrapSync(createStorage<{
    /** The language messages are translated into from the menu, like "en" or "spanish". */
    to?: string;
    /** "Translate" in the message menu. */
    menu?: boolean;
}>(createMMKVBackend("DELTACORD_TRANSLATE")));

/** Your phone's language, as a code the translator knows. */
function phoneLanguage(): string {
    try {
        const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? "en";
        const [lang, region] = locale.split("-");
        if (lang === "zh") return region === "TW" || region === "HK" ? "zh-TW" : "zh-CN";
        return languageCode(lang);
    } catch {
        return "en";
    }
}

const target = () => languageCode(store.to, phoneLanguage());
const title = (code: string) => {
    const name = nameOf(code);
    return name === code ? code : name[0].toUpperCase() + name.slice(1);
};

/** The words in a message worth translating: its text, or else its embed's. */
function textOf(message: any): string {
    const content = String(message?.content ?? "").trim();
    if (content) return content;
    const embed = (message?.embeds ?? [])[0];
    return [embed?.rawTitle ?? embed?.title, embed?.rawDescription ?? embed?.description].filter(Boolean).join("\n\n").trim();
}

async function showTranslation(message: any) {
    const text = textOf(message);
    if (!text) return;
    const to = target();
    showToast("Translating…");
    try {
        const result = await translate(text, to);
        const same = result.from === to || result.text.trim() === text;
        const author = message?.author?.globalName ?? message?.author?.username;
        openAlert("deltacord-translate", <AlertModal
            title={same ? `Already in ${title(to)}` : `${title(result.from)} → ${title(to)}`}
            content={`${author ? `${author}: ` : ""}${result.text}`}
            actions={<AlertActions>
                <AlertActionButton text="Copy" variant="secondary" onPress={() => {
                    clipboard.setString(result.text);
                    showToast("Copied");
                }} />
                <AlertActionButton text="Close" variant="primary" />
            </AlertActions>}
        />);
    } catch (e: any) {
        showToast(`Couldn't translate: ${e?.message ?? e}`);
    }
}

function TranslateSettings() {
    useProxy(store);
    const [draft, setDraft] = useState(store.to ?? "");
    const to = target();
    return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }}>
        <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={16}>
            <TableRowGroup title="Message menu">
                <TableSwitchRow
                    label="Translate in the message menu"
                    subLabel="Long-press a message and pick Translate to read it in your language."
                    value={store.menu ?? true}
                    onValueChange={(v: boolean) => void (store.menu = v)}
                />
            </TableRowGroup>
            <TextInput
                label="Translate into"
                value={draft}
                placeholder={`Your phone's language (${title(phoneLanguage())})`}
                onChange={(v: string) => {
                    setDraft(v);
                    store.to = v.trim() || undefined;
                }}
            />
            <Text variant="text-sm/medium" color="text-muted">
                {`Messages are translated into ${title(to)}. Type a language like spanish, japanese or es, or leave it empty to use your phone's language.`}
            </Text>
            <TableRowGroup title="Commands">
                <TableRow label="/translate" subLabel="Sends your text in another language." />
                <TableRow label="/translate-preview" subLabel="Shows a translation only to you; nothing is sent." />
            </TableRowGroup>
        </Stack>
    </ScrollView>;
}

let undo: (() => void) | undefined;

const textOption = { name: "text", displayName: "text", description: "What to translate", type: STRING, required: true };
const toOption = { name: "to", displayName: "to", description: "Language (like spanish, japanese or es). Default English.", type: STRING };

export default defineCorePlugin({
    manifest: {
        id: "deltacord.translate",
        name: "Translate",
        version: "1.1.0",
        description: "Long-press a message and pick Translate to read it in your language. /translate sends text in another language.",
        authors: [{ name: "Deltacord" }],
    },
    start() {
        const menu = onMessageMenu(message => {
            if ((store.menu ?? true) === false || !textOf(message)) return;
            return [{ key: "translate", label: `Translate to ${title(target())}`, onPress: () => void showTranslation(message) }];
        });
        const commands = registerCommands([
            {
                name: "translate",
                description: "Send text translated into another language",
                options: [textOption, toOption],
                async execute(args: any[], ctx: any) {
                    const to = languageCode(option(args, "to"));
                    try {
                        const result = await translate(String(option(args, "text") ?? ""), to);
                        return { content: result.text };
                    } catch (e: any) {
                        reply(ctx.channel.id, `Couldn't translate: ${e?.message ?? e}`);
                    }
                },
            },
            {
                name: "translate-preview",
                description: "Translate text for yourself (nothing is sent)",
                options: [textOption, toOption],
                async execute(args: any[], ctx: any) {
                    const to = languageCode(option(args, "to"));
                    try {
                        const result = await translate(String(option(args, "text") ?? ""), to);
                        reply(ctx.channel.id, `**${nameOf(result.from)} → ${nameOf(to)}**\n${result.text}`);
                    } catch (e: any) {
                        reply(ctx.channel.id, `Couldn't translate: ${e?.message ?? e}`);
                    }
                },
            },
        ]);
        undo = all(menu, commands);
    },
    stop() {
        undo?.();
        undo = undefined;
    },
    SettingsComponent: TranslateSettings,
} as any);
