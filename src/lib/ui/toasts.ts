import { Strings } from "@core/i18n";
import { findAssetId } from "@lib/api/assets";
import { lazyDestructure } from "@lib/utils/lazy";
import { toasts } from "@metro/common";
import { findByProps } from "@metro/wrappers";
import { Image } from "react-native";

const { uuid4 } = lazyDestructure(() => findByProps("uuid4"));

/** The picture for a toast in Discord's newer form ({ type: "image", src }). */
function imageOf(asset: number | undefined, alt: string) {
    if (asset == null) return undefined;
    try {
        const src = Image.resolveAssetSource(asset as any)?.uri;
        return src ? { type: "image", src, alt } : undefined;
    } catch {
        return undefined;
    }
}

export const showToast = (content: string, asset?: number) => {
    const key = `vd-toast-${uuid4()}`;
    try {
        // Discord 356 and newer: open(key, toast), where a toast is { text, icon }. Given the older
        // single object instead, Discord's toast area kept crashing ("position" of undefined).
        if (typeof toasts.open === "function" && toasts.open.length !== 1) {
            return toasts.open(key, { text: String(content), icon: imageOf(asset, String(content)) });
        }
        // Older Discord: one object. (Since build 182205/44707, icon instead of source, and a key.)
        return toasts.open({ key, content, source: asset, icon: asset });
    } catch (e) {
        console.warn("[Deltacord] Couldn't show a toast:", content, e);
    }
};

showToast.showCopyToClipboard = (message = Strings.COPIED_TO_CLIPBOARD) => {
    showToast(message, findAssetId("LinkIcon"));
};
