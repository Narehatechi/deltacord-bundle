/**
 * Free Emojis: without Nitro, custom emojis from other servers (and animated ones) are sent as
 * small emoji images (links) instead of being refused, and so are stickers you can't use (from
 * other servers, or Nitro-only ones). With Nitro, nothing changes.
 */
import { instead } from "@lib/api/patcher";
import { showToast } from "@lib/ui/toasts";
import { messageUtil } from "@metro/common";
import { findByProps, findByStoreNameLazy } from "@metro/wrappers";

import { defineCorePlugin } from "..";
import { all, onSend } from "../shared";

const UserStore = findByStoreNameLazy("UserStore");
const ChannelStore = findByStoreNameLazy("ChannelStore");
const StickerStore = findByStoreNameLazy("StickerStore");

/** Discord's sticker formats: PNG, animated PNG, Lottie (drawn by the app, no image) and GIF. */
const STICKER_FORMAT: Record<number, string> = { 1: "png", 2: "png", 4: "gif" };
const STICKER_SIZE = 160;
/** Discord's StickerSendability.SENDABLE. */
const SENDABLE = 0;

const SIZE = 48;

const hasNitro = () => {
    try {
        return (UserStore.getCurrentUser?.()?.premiumType ?? 0) > 0;
    } catch {
        return false;
    }
};

const emojiUrl = (emoji: any) =>
    `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? "gif" : "webp"}?size=${SIZE}&quality=lossless&name=${encodeURIComponent(emoji.name ?? "emoji")}`;

const stickerUrl = (sticker: any) => {
    const ext = STICKER_FORMAT[sticker?.format_type];
    if (!ext) return undefined;
    return `https://media.discordapp.net/stickers/${sticker.id}.${ext}?size=${STICKER_SIZE}&name=${encodeURIComponent(sticker.name ?? "sticker")}`;
};

/**
 * Stickers: the picker offers all of them, and the ones you can't really send go out as their
 * image (as a link) in a normal message instead.
 */
function freeStickers(parts: Array<() => unknown>) {
    const utils = findByProps("getStickerSendability", "isSendableSticker");
    if (typeof utils?.getStickerSendability !== "function") return;
    const realSendability = utils.getStickerSendability;
    const canReallySend = (sticker: any, channelId: string) => {
        try {
            return realSendability(sticker, UserStore.getCurrentUser?.(), ChannelStore.getChannel?.(channelId)) === SENDABLE;
        } catch {
            return true;
        }
    };

    parts.push(instead("getStickerSendability", utils, (args: any[], orig: any) => hasNitro() ? orig(...args) : SENDABLE));
    if (typeof utils.isSendableSticker === "function") {
        parts.push(instead("isSendableSticker", utils, (args: any[], orig: any) => hasNitro() ? orig(...args) : true));
    }

    if (typeof messageUtil?.sendStickers !== "function") return;
    // sendStickers(channelId, stickerIds, content, options, tts)
    parts.push(instead("sendStickers", messageUtil, (args: any[], orig: any) => {
        const [channelId, ids, content] = args;
        if (hasNitro() || !Array.isArray(ids)) return orig(...args);
        const real: string[] = [];
        const links: string[] = [];
        const skipped: string[] = [];
        for (const id of ids) {
            const sticker = StickerStore.getStickerById?.(id);
            if (!sticker || canReallySend(sticker, channelId)) real.push(id);
            else {
                const link = stickerUrl(sticker);
                if (link) links.push(link);
                else skipped.push(sticker.name ?? "sticker");
            }
        }
        if (skipped.length) {
            showToast(`${skipped.join(", ")} can't be sent without Nitro (it's drawn by Discord, not an image)`);
        }
        const text = typeof content === "string" ? content : "";
        if (!links.length) return real.length ? orig(...args) : undefined;
        const message = { content: [text, ...links].filter(Boolean).join("\n"), invalidEmojis: [], validNonShortcutEmojis: [], tts: false };
        if (real.length) {
            // Stickers you can send go as stickers (with your text); the rest follow as images.
            const sent = orig(channelId, real, ...args.slice(2));
            message.content = links.join("\n");
            Promise.resolve(sent).finally(() => messageUtil.sendMessage(channelId, message));
            return sent;
        }
        return messageUtil.sendMessage(channelId, message);
    }));
}

let undo: (() => void) | undefined;

export default defineCorePlugin({
    manifest: {
        id: "deltacord.freeemojis",
        name: "Free Emojis",
        version: "1.1.0",
        description: "Without Nitro, emojis from other servers, animated emojis and stickers you can't use are sent as images.",
        authors: [{ name: "Deltacord" }],
    },
    start() {
        const parts: Array<() => unknown> = [];

        // Let the emoji picker offer every emoji.
        const perms = findByProps("canUseEmojisEverywhere");
        for (const key of ["canUseEmojisEverywhere", "canUseAnimatedEmojis"]) {
            if (typeof perms?.[key] === "function") parts.push(instead(key, perms, () => true));
        }

        try {
            freeStickers(parts);
        } catch (e) {
            console.error("[Deltacord] Free stickers couldn't start", e);
        }

        parts.push(onSend((message, channelId) => {
            if (hasNitro()) return;
            const emojis: any[] = Array.isArray(message.validNonShortcutEmojis) ? message.validNonShortcutEmojis : [];
            if (!emojis.length) return;
            const guildId = ChannelStore.getChannel?.(channelId)?.guild_id;

            message.validNonShortcutEmojis = emojis.filter(emoji => {
                if (!emoji?.id) return true; // A normal (Unicode) emoji.
                const usable = emoji.guildId === guildId && !emoji.animated && emoji.available !== false;
                if (usable) return true;
                const tag = new RegExp(`<a?:[^:>\\s]+:${emoji.id}>`, "g");
                message.content = message.content.replace(tag, emojiUrl(emoji));
                return false;
            });
        }));

        undo = all(...parts);
    },
    stop() {
        undo?.();
        undo = undefined;
    },
} as any);
