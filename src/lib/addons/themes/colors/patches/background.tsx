import { colorsPref } from "@lib/addons/themes/colors/preferences";
import { _colorRef } from "@lib/addons/themes/colors/updater";
import { after } from "@lib/api/patcher";
import { useObservable } from "@lib/api/storage";
import { findInReactTree } from "@lib/utils";
import { findByDisplayNameLazy } from "@metro";
import { findByFilePath, findByName } from "@metro/wrappers";
import { getLazyContext } from "@metro/lazy";
import chroma from "chroma-js";
import { isOn } from "@core/deltacord/animations";
import { useEffect, useRef } from "react";
import { Animated, Easing, ImageBackground, StyleSheet, View } from "react-native";
import { logger } from "@lib/utils/logger";

const Messages = findByDisplayNameLazy("MessagesConnected");

/** For Doctor: how the chat background got into Discord's message list, and if it's being drawn. */
export const backgroundStatus = { how: "not yet" as string, drawn: 0 };

function ThemeBackground({ children }: { children: React.ReactNode; }) {
    useObservable([colorsPref]);

    if (!_colorRef.current
        || colorsPref.customBackground === "hidden"
        || !_colorRef.current.background?.url
        || _colorRef.current.background?.blur && (typeof _colorRef.current.background?.blur !== "number")
    ) {
        return children;
    }

    if (isOn("drift")) {
        return <DriftingBackground uri={_colorRef.current.background.url} blur={_colorRef.current.background?.blur}>
            {children}
        </DriftingBackground>;
    }

    return <ImageBackground
        style={{ flex: 1, height: "100%" }}
        source={{ uri: _colorRef.current.background?.url }}
        blurRadius={_colorRef.current.background?.blur}
    >
        {children}
    </ImageBackground>;
}

/**
 * The picture drifts and zooms very slowly (about half a minute each way), like a slow camera
 * pan. Moved on the native side, so it costs Discord nothing while you scroll.
 */
function DriftingBackground({ uri, blur, children }: { uri: string; blur?: number; children: React.ReactNode; }) {
    const t = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(t, { toValue: 1, duration: 28_000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
            Animated.timing(t, { toValue: 0, duration: 28_000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ]));
        loop.start();
        return () => loop.stop();
    }, []);
    return <View style={{ flex: 1, height: "100%", overflow: "hidden" }}>
        <Animated.Image
            source={{ uri }}
            blurRadius={blur}
            resizeMode="cover"
            style={[StyleSheet.absoluteFill, {
                transform: [
                    { scale: t.interpolate({ inputRange: [0, 1], outputRange: [1.08, 1.16] }) },
                    { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-10, 10] }) },
                    { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [6, -6] }) },
                ],
            }]}
        />
        {children}
    </View>;
}

function onRender(_: any, ret: any) {
    backgroundStatus.drawn++;
    if (!_colorRef.current || !_colorRef.current.background?.url) return;

    // The message list's own background, made see-through so the picture shows. Older Discord
    // marks it with HACK_fixModalInteraction; otherwise it's the outermost part with a colour.
    const messagesComponent = findInReactTree(
        ret,
        x => x && "HACK_fixModalInteraction" in x.props && x?.props?.style
    ) ?? (ret?.props?.style && StyleSheet.flatten(ret.props.style)?.backgroundColor != null ? ret : null);

    // Lets the picture show through the message list. Discord's colour can come in a form the
    // colour library can't read; then the list is simply see-through, and the picture still shows.
    // (If this threw, Deltacord's crash protection would turn the whole background off.)
    if (messagesComponent) {
        let backgroundColor = "transparent";
        try {
            const flattened = StyleSheet.flatten(messagesComponent.props.style);
            const base = flattened?.backgroundColor;
            backgroundColor = chroma(typeof base === "string" || typeof base === "number" ? base : "black")
                .alpha(1 - (_colorRef.current.background?.opacity ?? 1))
                .hex();
        } catch { }
        try {
            messagesComponent.props.style = StyleSheet.flatten([messagesComponent.props.style, { backgroundColor }]);
        } catch { }
    }

    return <ThemeBackground>{ret}</ThemeBackground>;
}

/** The object whose `render` draws the message list (Discord has shipped it a few ways). */
function renderHolder(messages: any) {
    if (typeof messages?.render === "function") return messages;
    if (typeof messages?.type?.render === "function") return messages.type;
    return null;
}

/**
 * Discord 356 and newer: the message list is a plain function (it takes ref as a prop), so
 * there's no render to patch. Its module's export is patched instead, which Discord reads each
 * time it draws the chat.
 */
function patchExport(): (() => void) | undefined {
    // Found by the function's own name (Discord 356 no longer gives it a displayName), or by its file.
    let exports: any;
    try {
        exports = findByName("MessagesConnected", false);
    } catch { }
    if (typeof exports?.default !== "function") {
        try {
            exports = findByFilePath("modules/messages/native/Messages.tsx");
        } catch { }
    }
    if (typeof exports?.default !== "function") return undefined;
    backgroundStatus.how = "message list (by name)";
    return after("default", exports, onRender);
}

export default function patchChatBackground() {
    let unpatch: (() => void) | undefined;
    let stopped = false;
    const apply = (messages: any) => {
        if (stopped || unpatch) return;
        const holder = renderHolder(messages);
        if (!holder) {
            try {
                unpatch = patchExport();
                if (unpatch) return;
            } catch (e) {
                logger.error("Failed to patch chat background.", e);
                return;
            }
            // Not a shape we can patch: the chat just won't show a theme's background picture.
            logger.warn("Chat background: Discord's message list can't be patched in this version");
            return;
        }
        try {
            unpatch = after("render", holder, onRender);
            backgroundStatus.how = "message list (render)";
        } catch (e) {
            logger.error("Failed to patch chat background.", e);
        }
    };
    try {
        const context = getLazyContext(Messages);
        if (context) context.getExports(apply);
        else apply(Messages);
    } catch (e) {
        logger.error("Failed to patch chat background.", e);
    }
    // Discord 356's message list has no displayName, so the lookup above never answers. Look for
    // it by name and file instead, as Discord loads (it's loaded with the first chat you open).
    let tries = 0;
    const retry = () => {
        if (stopped || unpatch) return;
        try {
            unpatch = patchExport();
        } catch { }
        if (!unpatch && ++tries < 40) setTimeout(retry, 3_000);
        else if (!unpatch) backgroundStatus.how = "not found";
    };
    setTimeout(retry, 1_500);
    return () => {
        stopped = true;
        unpatch?.();
    };
}
