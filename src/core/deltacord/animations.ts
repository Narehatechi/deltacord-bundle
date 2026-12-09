/**
 * Deltacord's smooth animations, each with its own switch (Deltacord settings > Animations):
 *
 * - screens: Deltacord's pages ease in (fade and rise) when they open
 * - transitions: how Discord's screens move when you open one (Discord's own, slide, fade, zoom)
 * - themeFade: switching themes cross-fades instead of snapping (needs module 1.33.0)
 * - drift: the theme's background picture drifts and zooms very slowly
 * - startup: the startup animation eases away into Discord (needs module 1.33.0)
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import { callNative } from "@lib/api/native/bridge";
import { writeFile } from "@lib/api/native/fs";
import { before } from "@lib/api/patcher";
import { findByPropsAll } from "@metro/wrappers";

export type Transition = "discord" | "slide" | "fade" | "zoom";

export const TRANSITIONS: { value: Transition; label: string; description: string; }[] = [
    { value: "slide", label: "Slide", description: "Screens slide in from the side" },
    { value: "fade", label: "Fade up", description: "Screens fade in while rising a little" },
    { value: "zoom", label: "Zoom", description: "Screens grow out of the middle" },
    { value: "discord", label: "Discord's own", description: "However Discord does it" },
];

export const animations = wrapSync(createStorage<{
    screens?: boolean;
    transitions?: Transition;
    themeFade?: boolean;
    drift?: boolean;
    startup?: boolean;
}>(createMMKVBackend("DELTACORD_ANIMATIONS")));

export const isOn = (key: "screens" | "themeFade" | "drift" | "startup") => animations[key] ?? true;
export const transition = (): Transition => animations.transitions ?? "slide";

/** The module reads the startup one before Deltacord loads, from a file. */
export function saveForModule() {
    writeFile("animations.json", JSON.stringify({ startup: isOn("startup") })).catch(() => { });
}

/** react-native-screens' name for each transition. */
const NATIVE: Record<Exclude<Transition, "discord">, string> = {
    slide: "slide_from_right",
    fade: "fade_from_bottom",
    zoom: "scale_from_center",
};

/** Screens shown as cards (not modals, sheets or overlays), whose movement Discord left to the default. */
const isPlainScreen = (options: any) =>
    options && (options.presentation == null || options.presentation === "card")
    && (options.animation == null || options.animation === "default");

let unpatchTransitions: (() => void) | undefined;
export const transitionStatus = { stacks: 0 };

/**
 * Discord's screens are react-native-screens native stacks. Every stack draws through
 * NativeStackView, so each screen's options are adjusted there just before it's shown.
 */
export function startTransitions() {
    if (unpatchTransitions) return;
    const modules = findByPropsAll("NativeStackView").filter((m: any) => typeof m?.NativeStackView === "function");
    const undo = modules.map((m: any) => before("NativeStackView", m, (args: any[]) => {
        const choice = transition();
        const props = args[0];
        if (choice === "discord" || !props?.descriptors) return;
        const descriptors: Record<string, any> = {};
        for (const [key, d] of Object.entries<any>(props.descriptors)) {
            descriptors[key] = isPlainScreen(d?.options)
                ? { ...d, options: { ...d.options, animation: NATIVE[choice], animationDuration: 320 } }
                : d;
        }
        args[0] = { ...props, descriptors };
    }));
    transitionStatus.stacks = modules.length;
    unpatchTransitions = () => undo.forEach(u => u());
}

/**
 * Changes Discord's look with a cross-fade: a picture of the screen is put on top, the change
 * happens underneath, and the picture fades away. Without the module, or with the switch off,
 * the change just happens.
 */
export async function crossFade<T>(change: () => T): Promise<Awaited<T>> {
    if (!isOn("themeFade")) return await change();
    let held = false;
    try {
        held = !!(await Promise.race([
            callNative("deltacord.screen.hold"),
            new Promise(resolve => setTimeout(() => resolve(false), 700)),
        ]));
    } catch { }
    try {
        return await change();
    } finally {
        // A moment for Discord to draw the new look before the old one fades.
        if (held) setTimeout(() => void callNative("deltacord.screen.release", 520).catch(() => { }), 120);
    }
}
