/**
 * Visits: now and then, someone slides in from the side of the screen, says hello in a text box,
 * waits for your answer (a few rounds of it), and slides back out. Made for Toriel, with a sprite sheet you import yourself: Deltacord comes
 * with no game art, and your copy stays on your phone.
 *
 * Drawn next to Discord's toast layer, which sits over the whole app. Only she (tap to
 * send her off early) and her text box can be tapped; everything around them works as usual. She doesn't come
 * while you're typing, in a call, or away from Discord.
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import { callNative } from "@lib/api/native/bridge";
import { NativeFileModule } from "@lib/api/native/modules";
import { onJsxCreate } from "@lib/api/react/jsx";
import { findByStoreNameLazy } from "@metro/wrappers";
import { Component, createElement, Fragment, isValidElement, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Dimensions, Easing, Image, Keyboard, PixelRatio, Pressable, Text, View } from "react-native";

import { toBase64 } from "./bytes";
import { appOnScreen, builtinSound, playSoundSource } from "./extras";
import { decodePng, encodePng, fromBase64, Pixels, visitorFrames } from "./pixels";
import { fillGreeting, Line, LINES, nextVisit, pickGreeting } from "./visitorLines";

const UserStore = findByStoreNameLazy("UserStore");
const AuthenticationStore = findByStoreNameLazy("AuthenticationStore");
const SelectedChannelStore = findByStoreNameLazy("SelectedChannelStore");

const DIR = "pyoncord/deltacord-visitor";
const FONT = "ggsans-Normal";
const HOUR = 3_600_000;

export type VisitEvery = "often" | "sometimes" | "rarely";
export type VisitSide = "right" | "left" | "either";
export type VisitSize = "small" | "medium" | "large";
export const VISIT_EVERY: { value: VisitEvery; label: string; hours: number; }[] = [
    { value: "often", label: "About every hour", hours: 1 },
    { value: "sometimes", label: "A few times a day", hours: 4 },
    { value: "rarely", label: "About once a day", hours: 22 },
];
export const VISIT_SIDES: { value: VisitSide; label: string; }[] = [
    { value: "right", label: "Right" },
    { value: "left", label: "Left" },
    { value: "either", label: "Either" },
];
/** About how tall she is, in screen units. */
export const VISIT_SIZES: { value: VisitSize; label: string; height: number; }[] = [
    { value: "small", label: "Small", height: 115 },
    { value: "medium", label: "Medium", height: 155 },
    { value: "large", label: "Large", height: 210 },
];

/** One picture ready to draw: a file, and its real size in screen pixels. */
interface Frame { uri: string; width: number; height: number; }

export const visitor = wrapSync(createStorage<{
    enabled?: boolean;
    every?: VisitEvery;
    side?: VisitSide;
    size?: VisitSize;
    voice?: boolean;
    /** Lets you answer her (off: she says one line and goes). */
    answers?: boolean;
    /** Your own greetings, and whether to use only those. */
    lines?: string[];
    onlyMine?: boolean;
    /** The sprites as imported (files), and enlarged for this screen. */
    sources?: string[];
    frames?: Frame[];
    nextAt?: number;
    lastLine?: string;
}>(createMMKVBackend("DELTACORD_VISITOR")));

export const hasSprites = () => (visitor.frames?.length ?? 0) > 0;
export const visitorStatus = { mounted: false, visits: 0, answers: 0, error: "" };

// ----------------------------------------------------------------- sprites

const docs = () => NativeFileModule.getConstants().DocumentsDirPath;
const write = (name: string, bytes: Uint8Array) => NativeFileModule.writeFile("documents", `${DIR}/${name}`, toBase64(bytes), "base64");
const remove = (name: string) => void NativeFileModule.removeFile?.("documents", `${DIR}/${name}`)?.catch?.(() => { });
const nameIn = (path: string) => path.split("/").pop()!;

async function readPng(path: string): Promise<Pixels> {
    return decodePng(fromBase64(await NativeFileModule.readFile(path, "base64")));
}

/** Enlarges the sprites by a whole number of real screen pixels, so the pixel art stays even. */
async function enlarge(sprites: Pixels[]): Promise<Frame[]> {
    const wanted = VISIT_SIZES.find(s => s.value === (visitor.size ?? "medium"))!.height * PixelRatio.get();
    const scale = Math.max(1, Math.round(wanted / sprites[0].height));
    const stamp = Date.now().toString(36);
    const frames: Frame[] = [];
    for (const [i, sprite] of sprites.entries()) {
        // A new name each time: Android keeps showing the old picture for a name it has seen.
        const name = `shown-${stamp}-${i}.png`;
        await write(name, encodePng(sprite, scale));
        frames.push({ uri: `file://${docs()}/${DIR}/${name}`, width: sprite.width * scale, height: sprite.height * scale });
    }
    return frames;
}

function useFrames(frames: Frame[]) {
    for (const old of visitor.frames ?? []) remove(nameIn(old.uri));
    visitor.frames = frames;
}

/** Lets you pick her sprites (a PNG). Returns false if you backed out. */
export async function importSprites(): Promise<boolean> {
    let picked: any;
    try {
        picked = await callNative("deltacord.files.pick", "image/png", DIR, 10);
    } catch (e: any) {
        const message = String(e?.message ?? e).split("\n")[0];
        throw new Error(/not registered|isn't available/i.test(message) ? "Update the Deltacord module in Deltacord Manager to import files" : message);
    }
    if (!picked?.path) return false;
    try {
        const sprites = visitorFrames(await readPng(picked.path));
        const stamp = Date.now().toString(36);
        const sources: string[] = [];
        for (const [i, sprite] of sprites.entries()) {
            const name = `sprite-${stamp}-${i}.png`;
            await write(name, encodePng(sprite));
            sources.push(name);
        }
        const frames = await enlarge(sprites);
        for (const old of visitor.sources ?? []) remove(old);
        visitor.sources = sources;
        useFrames(frames);
    } finally {
        remove(nameIn(picked.path));
    }
    return true;
}

/** Draws the sprites again at the size chosen now. */
export async function resizeSprites() {
    const sources = visitor.sources ?? [];
    if (!sources.length) return;
    const sprites: Pixels[] = [];
    for (const name of sources) sprites.push(await readPng(`${docs()}/${DIR}/${name}`));
    useFrames(await enlarge(sprites));
}

export function removeSprites() {
    for (const name of visitor.sources ?? []) remove(name);
    useFrames([]);
    visitor.sources = [];
}

// ------------------------------------------------------------------- visits

interface Visit { id: number; line: Line; name?: string; side: "left" | "right"; frames: Frame[]; }

let show: ((visit: Visit) => void) | undefined;
let visiting = false;

/** Brings her in now. False if there's nobody to show or nowhere to show her. */
export function visitNow(line?: Line): boolean {
    if (!show || visiting || !hasSprites()) return false;
    if (!line) {
        line = pickGreeting([...(visitor.lines ?? [])], !!visitor.onlyMine, new Date().getHours(), visitor.lastLine);
        visitor.lastLine = line.say;
    }
    const me = UserStore.getCurrentUser?.();
    const side = visitor.side ?? "right";
    visiting = true;
    visitorStatus.visits++;
    show({
        id: Date.now(),
        line,
        name: me?.globalName ?? me?.username,
        side: side === "either" ? (Math.random() < 0.5 ? "left" : "right") : side,
        frames: (visitor.frames ?? []).map(f => ({ ...f })),
    });
    return true;
}

function goodMoment(): boolean {
    if (!appOnScreen()) return false;
    try {
        if (Keyboard.isVisible?.()) return false;
        if (AuthenticationStore.isAuthenticated?.() === false) return false;
        if (SelectedChannelStore.getVoiceChannelId?.()) return false;
    } catch { }
    return true;
}

export const planNextVisit = () => {
    const hours = VISIT_EVERY.find(e => e.value === (visitor.every ?? "sometimes"))!.hours;
    visitor.nextAt = nextVisit(Date.now(), hours * HOUR, Math.random());
};

function check() {
    try {
        if (visitor.enabled === false || !hasSprites()) return;
        if (!visitor.nextAt) return planNextVisit();
        if (Date.now() < visitor.nextAt || !goodMoment()) return;
        if (visitNow()) planNextVisit();
    } catch (e) {
        visitorStatus.error = String((e as Error)?.message ?? e);
    }
}

/** How long she waits for an answer before leaving you to it. */
const PATIENCE = 25_000;

function Visitor({ visit, onGone }: { visit: Visit; onGone: () => void; }) {
    const screen = Dimensions.get("window").width;
    const ratio = PixelRatio.get();
    const slide = useRef(new Animated.Value(0)).current;
    const box = useRef(new Animated.Value(0)).current;
    const [line, setLine] = useState(visit.line);
    const [here, setHere] = useState(false);
    const [typed, setTyped] = useState(0);
    const leaving = useRef(false);

    const chars = useMemo(() => [...fillGreeting(line.say, visit.name)], [line]);
    const answers = visitor.answers === false ? [] : line.answers ?? [];
    const done = typed >= chars.length;
    const talking = here && !done;

    const leave = () => {
        if (leaving.current) return;
        leaving.current = true;
        Animated.sequence([
            Animated.timing(box, { toValue: 0, duration: 160, useNativeDriver: true }),
            Animated.timing(slide, { toValue: 0, duration: 650, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        ]).start(onGone);
    };
    const answer = (to: string) => {
        if (leaving.current || !done) return;
        setTyped(0);
        setLine(LINES[to]);
        visitorStatus.answers++;
    };

    // In she comes.
    useEffect(() => {
        Animated.sequence([
            Animated.timing(slide, { toValue: 1, duration: 800, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
            Animated.timing(box, { toValue: 1, duration: 160, useNativeDriver: true }),
        ]).start(({ finished }: { finished: boolean; }) => {
            if (finished && !leaving.current) setHere(true);
        });
    }, []);

    // One letter at a time; then she waits for an answer, or leaves you time to read and goes.
    useEffect(() => {
        if (!here || leaving.current) return;
        if (done) {
            const timer = setTimeout(leave, answers.length ? PATIENCE : 3500 + chars.length * 30);
            return () => clearTimeout(timer);
        }
        const before = chars[typed - 1] ?? "";
        const timer = setTimeout(() => {
            if (leaving.current) return;
            if (visitor.voice && typed % 2 === 0 && /\S/.test(chars[typed])) void playSoundSource(builtinSound("blip.wav"), 0.5, 0.9);
            setTyped(typed + 1);
        }, /[.!?,]/.test(before) ? 220 : 42);
        return () => clearTimeout(timer);
    }, [here, typed, line]);

    const [closed, open] = visit.frames;
    // Mouth moves every few letters while she talks.
    const mouthOpen = talking && !!open && Math.floor(typed / 3) % 2 === 1;
    const width = closed.width / ratio, height = closed.height / ratio;
    const right = visit.side === "right";
    const picture = (frame: Frame, visible: boolean) => (
        <Image
            key={frame.uri}
            source={{ uri: frame.uri }}
            fadeDuration={0}
            style={{ position: "absolute", left: 0, top: 0, width, height, opacity: visible ? 1 : 0 }}
        />
    );

    return (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, overflow: "hidden", zIndex: 1000, elevation: 1000 }}>
            <View pointerEvents="box-none" style={{ position: "absolute", left: 8, right: 8, bottom: 110, flexDirection: right ? "row-reverse" : "row", alignItems: "flex-end", gap: 8 }}>
                <Animated.View style={{ transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [(right ? 1 : -1) * (width + 24), 0] }) }] }}>
                    <Pressable onPress={leave} accessibilityLabel="Visitor. Tap to say goodbye" style={{ width, height }}>
                        {picture(closed, !mouthOpen)}
                        {open && picture(open, mouthOpen)}
                    </Pressable>
                </Animated.View>
                {/* Level with her head when it's short; grows upwards when it's not, so she stays put. */}
                <Animated.View pointerEvents="box-none" style={{ flexShrink: 1, maxWidth: Math.min(300, screen - width - 32), minHeight: height, opacity: box }}>
                    <Pressable
                        onPress={() => talking ? setTyped(chars.length) : !answers.length && leave()}
                        style={{ backgroundColor: "#000000", borderWidth: 3, borderColor: "#FFFFFF", paddingHorizontal: 12, paddingVertical: 10 }}
                    >
                        {/* Everything is laid out from the start, so the box doesn't grow as she talks. */}
                        <Text accessibilityLabel={chars.join("")} style={{ color: "#FFFFFF", fontFamily: FONT, fontSize: 16, lineHeight: 22 }}>
                            {`* ${chars.slice(0, typed).join("")}`}
                            <Text style={{ color: "transparent" }}>{chars.slice(typed).join("")}</Text>
                        </Text>
                        {answers.length > 0 && <View style={{ marginTop: 6, opacity: done ? 1 : 0 }}>
                            {answers.map(({ text, to }) => (
                                <Pressable
                                    key={text}
                                    disabled={!done}
                                    onPress={() => answer(to)}
                                    accessibilityRole="button"
                                    accessibilityLabel={text}
                                    style={{ minHeight: 40, justifyContent: "center" }}
                                >
                                    {({ pressed }: { pressed: boolean; }) => <Text style={{ color: pressed ? "#FFFFFF" : "#FFFF00", fontFamily: FONT, fontSize: 16, lineHeight: 22 }}>
                                        {`> ${text}`}
                                    </Text>}
                                </Pressable>
                            ))}
                        </View>}
                    </Pressable>
                </Animated.View>
            </View>
        </View>
    );
}

/** If drawing her goes wrong, she's simply not there; Discord carries on. */
class Safe extends Component<{ onError: () => void; children: any; }, { failed: boolean; }> {
    state = { failed: false };
    static getDerivedStateFromError() {
        return { failed: true };
    }
    componentDidCatch(error: unknown) {
        visitorStatus.error = String((error as Error)?.message ?? error);
        this.props.onError();
    }
    render() {
        return this.state.failed ? null : this.props.children;
    }
}

function VisitorHost() {
    const [ready, setReady] = useState(false);
    const [step, setStep] = useState(0);
    useEffect(() => {
        setTimeout(async () => {
            try {
                const nav = require("@metro/common").NavigationNative;
                const real = nav.useNavigation;
                try { nav.useNavigation = () => ({ push() { }, goBack() { } }); } catch { void real; }
                const st = require("./profiles/storage");
                const art = (a: number[], b: number[], w: number, h: number) => {
                    const data = new Uint8Array(w * h * 4);
                    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...((x >> 3) + (y >> 3)) % 2 ? a : b, 255], (y * w + x) * 4);
                    return `data:image/png;base64,${toBase64(encodePng({ width: w, height: h, data }))}`;
                };
                const base = { userId: "1", savedAt: Date.now(), bio: "", pronouns: "", hasAvatarImage: true };
                await st.putProfile({ ...base, id: "t1", kind: "main", label: "Test profile one", name: "Sample", pronouns: "she/her", bio: "A made-up bio.\nWith two lines.", avatarHash: "x", bannerHash: "y", hasBannerImage: true, themeColors: [0x2a9d8f, 0xe9c46a], customStatus: { text: "testing things", emojiId: "0", emojiName: "✨", expiresAtMs: "0" }, presence: "idle", collectibles: [{ skuId: "1", type: 1 }], nameplate: { skuId: "2" }, primaryGuildId: null }, { avatar: art([240, 120, 160], [250, 220, 230], 64, 64), banner: art([40, 60, 120], [90, 120, 200], 240, 72) });
                await st.putProfile({ ...base, id: "t2", kind: "main", label: "A second one with quite a long name to see it cut", name: "Second", avatarHash: "z", accentColor: 0x8844cc }, { avatar: art([60, 180, 120], [200, 240, 210], 64, 64) });
                await st.addHistory({ id: "h1", at: Date.now(), replacedBy: "x", profile: { ...base, id: "h1p", kind: "main", label: 'Before "Test profile one"', name: "Older me", avatarHash: "q" } }, { avatar: art([200, 80, 60], [255, 200, 120], 64, 64) });
                await require("@lib/api/native/fs").writeFile("visitor-selftest-result.json", "ready");
                setReady(true);
                setTimeout(() => setStep(1), 45_000);
            } catch (e) {
                await require("@lib/api/native/fs").writeFile("visitor-selftest-result.json", String((e as Error)?.stack ?? e));
            }
        }, 9_000);
    }, []);
    if (!ready) return null;
    const Page = require("./profiles/ProfilesPage").default;
    return <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "#1e1f22", paddingTop: 40 }}>
        <Safe key={step} onError={() => { require("@lib/api/native/fs").writeFile("visitor-selftest-result.json", `render: ${visitorStatus.error}`); }}><Page /></Safe>
    </View>;
}

let started = false;
/** Early in startup: adds her layer next to Discord's toasts. */
export function startVisitorLayer() {
    if (started) return;
    started = true;
    onJsxCreate("AppToastContainer", (_component: any, ret: any) => {
        if (!isValidElement(ret)) return ret;
        return createElement(Fragment, { key: (ret as any).key ?? undefined }, ret, createElement(VisitorHost));
    });
    setTimeout(check, 45_000);
    setInterval(check, 60_000);
}

/** For Deltacord's own emulator test: a plain made-up figure instead of real sprites. */
export async function visitorSelfTest() {
    const figure = (mouth: boolean): Pixels => {
        const data = new Uint8Array(40 * 60 * 4);
        for (let y = 0; y < 60; y++) for (let x = 0; x < 40; x++) {
            const edge = x < 2 || x > 37 || y < 2 || y > 57;
            const check = (x + y) % 2 === 0 && y > 30;
            const c = edge || check || (mouth && y > 18 && y < 24 && x > 14 && x < 26) ? 0 : 255;
            data.set([c, c, c, 255], (y * 40 + x) * 4);
        }
        return { width: 40, height: 60, data };
    };
    const kept = visitor.frames;
    visitor.frames = await enlarge([figure(false), figure(true)]);
    const shown = visitNow({ say: "Hello! This is a test visit. Is every pixel the same size?", answers: [{ text: "Test answer", to: "pie" }, { text: "Second answer", to: "nopie" }] });
    const result = { shown, ...visitorStatus, frames: visitor.frames.map(f => ({ ...f })), ratio: PixelRatio.get() };
    visitor.frames = kept ?? [];
    return result;
}
