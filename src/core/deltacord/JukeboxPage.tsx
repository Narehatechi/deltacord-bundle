/**
 * Deltacord > Jukebox: play music or sounds through your mic, so everyone in a voice call hears
 * them. The module mixes the song into what Discord reads from the microphone; this page keeps
 * your imported songs and works the controls.
 */
import { createMMKVBackend, createStorage, useProxy, wrapSync } from "@core/vendetta/storage";
import { findAssetId } from "@lib/api/assets";
import { callNative, callNativeSync } from "@lib/api/native/bridge";
import { openAlert } from "@lib/ui/alerts";
import { AlertActionButton, AlertActions, AlertModal, Button, Stack, TableRow, TableRowGroup, TableSwitchRow, Text } from "@metro/common/components";
import { findByProps } from "@metro/wrappers";
import { useEffect, useState } from "react";
import { Dimensions, ScrollView, View } from "react-native";

interface Song { path: string; name: string; size: number; }
type Repeat = "off" | "all" | "one";
const REPEATS: Repeat[] = ["off", "all", "one"];
const REPEAT_LABEL: Record<Repeat, string> = { off: "Repeat: off", all: "Repeat: all", one: "Repeat: one" };

export const jukebox = wrapSync(createStorage<{
    songs?: Song[];
    /** Short sounds for the effects pad. */
    effects?: Song[];
    /** Sound effects loudness, 0-2. */
    effectsVolume?: number;
    /** Music loudness, 0-2. */
    volume?: number;
    /** Your own voice while music plays, 0-1 (0: only the music goes out). */
    voice?: number;
    /** Hear the music yourself as well. */
    hear?: boolean;
    loop?: boolean;
    /** After a song: stop, go on through the list ("all"), or play it again ("one"). */
    repeat?: Repeat;
    shuffle?: boolean;
    /** Lower the music while you talk. */
    duck?: boolean;
    /** Fade songs in, and out when stopped. */
    fade?: boolean;
    /** How loud you hear it yourself, 0-1.5. */
    hearVolume?: number;
    /** The Jukebox button in voice call controls. */
    button?: boolean;
    /** The fun stuff: speed, backwards and sound effects. */
    fun?: Fun;
}>(createMMKVBackend("DELTACORD_JUKEBOX")));

/** Sound effects that change how everything sounds. Speed and backwards are separate. */
const SOUNDS = [
    ["echo", "Echo"],
    ["crush", "8-bit"],
    ["robot", "Robot"],
    ["radio", "Radio"],
    ["underwater", "Underwater"],
    ["bass", "Bass boost"],
    ["wobble", "Wobble"],
] as const;
type Sound = typeof SOUNDS[number][0];
type Fun = Partial<Record<Sound | "reverse" | "voiceToo", boolean>> & { speed?: number; };
const SPEEDS: [number, string][] = [[0.5, "0.5× deep"], [0.75, "0.75×"], [1, "1× normal"], [1.25, "1.25×"], [1.5, "1.5×"], [2, "2× chipmunk"]];

function applyFx() {
    native("deltacord.jukebox.fx", JSON.stringify({ speed: 1, ...jukebox.fun })).catch(() => { });
}

function setFun(change: Fun) {
    jukebox.fun = { ...jukebox.fun, ...change };
    applyFx();
}

interface State {
    path?: string | null;
    playing?: boolean;
    paused?: boolean;
    position?: number;
    duration?: number;
    error?: string | null;
    micOpen?: boolean;
    micRate?: number;
    micReads?: number;
    effectsPlaying?: number;
    queueLength?: number;
    queueIndex?: number;
    repeat?: Repeat;
    shuffle?: boolean;
    ducking?: boolean;
    reverse?: boolean;
    preparing?: boolean;
    speed?: number;
    voiceFx?: boolean;
}

const VOLUMES = [0.25, 0.5, 0.75, 1, 1.5, 2];
const VOICES: [number, string][] = [[1, "Mix with my voice"], [0.5, "My voice quieter"], [0, "Only the music"]];

function buttonStatus() {
    try {
        const { jukeboxButtonStatus: b } = require("./jukeboxButton");
        if (b.error) return `It hit a problem: ${b.error}`;
        if (b.drawn) return "It's showing in calls.";
        if (b.found) return "Discord's soundboard button was found.";
        const { seenCallParts } = require("./jukeboxButton");
        if (seenCallParts.size) return `Not found yet. Call parts seen: ${[...seenCallParts].join(", ")}`;
        return "It shows up once you're in a call with the soundboard button.";
    } catch {
        return "";
    }
}

const clock = (s = 0) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const prettyName = (name: string) => name.replace(/^picked-[a-z0-9]+-/, "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_/g, " ");

/**
 * Calls the module: the instant connection when this phone has it, otherwise the regular one
 * (some Discord versions don't have the part the instant one goes through).
 */
async function native(method: string, ...args: any[]): Promise<any> {
    try {
        return callNativeSync(method, ...args);
    } catch {
        return await callNative(method, ...args);
    }
}

/** What's playing, or null if the module doesn't have the jukebox. */
async function nativeState(): Promise<State | null> {
    try {
        return (await native("deltacord.jukebox.state")) ?? null;
    } catch {
        return null;
    }
}

function applySettings() {
    native("deltacord.jukebox.set", jukebox.volume ?? 1, jukebox.voice ?? 1, jukebox.hear ?? true, jukebox.effectsVolume ?? 1,
        jukebox.duck ?? false, jukebox.fade ?? true, jukebox.hearVolume ?? 0.6).catch(() => { });
}

/**
 * A short message shown at the top of the Jukebox. Not Discord's pop-ups: those crashed Discord
 * when shown from a call or the Jukebox sheet.
 */
let note: { text: string; bad: boolean; at: number; } | undefined;
const noteListeners = new Set<() => void>();
const say = (text: string, bad = false) => {
    note = { text, bad, at: Date.now() };
    noteListeners.forEach(l => l());
    // Gone again after five seconds.
    setTimeout(() => noteListeners.forEach(l => l()), 5100);
};

function fail(e: unknown) {
    say(String((e as Error)?.message ?? e), true);
}

async function importSong() {
    try {
        const picked = await callNative("deltacord.files.pick", "audio/*", "pyoncord/jukebox", 60);
        if (!picked?.path) return;
        jukebox.songs = [...(jukebox.songs ?? []), { path: picked.path, name: prettyName(String(picked.name ?? "song")), size: Number(picked.size) || 0 }];
        say("Added to the jukebox");
    } catch (e) {
        fail(e);
    }
}

async function importEffect() {
    try {
        const picked = await callNative("deltacord.files.pick", "audio/*", "pyoncord/jukebox", 5);
        if (!picked?.path) return;
        jukebox.effects = [...(jukebox.effects ?? []), { path: picked.path, name: prettyName(String(picked.name ?? "sound")), size: Number(picked.size) || 0 }];
        say("Added to the sound effects");
    } catch (e) {
        fail(e);
    }
}

function playEffect(effect: Song, micOpen: boolean) {
    if (!micOpen) {
        say("Join a voice call with your mic on first");
        return;
    }
    applySettings();
    native("deltacord.jukebox.effect", effect.path).catch(fail);
}

function removeEffect(effect: Song) {
    openAlert("deltacord-jukebox-remove-effect", <AlertModal
        title={`Remove ${effect.name}?`}
        content="It's deleted from Deltacord. The file you imported it from stays where it was."
        actions={<AlertActions>
            <AlertActionButton text="Remove" variant="destructive" onPress={() => {
                native("deltacord.jukebox.remove", effect.path).catch(() => { });
                jukebox.effects = (jukebox.effects ?? []).filter(s => s.path !== effect.path);
            }} />
            <AlertActionButton text="Cancel" variant="secondary" />
        </AlertActions>}
    />);
}

/** The effects pad: a grid of buttons, each plays its sound through your mic straight away. */
function EffectsPad({ state, inSheet }: { state: State; inSheet: boolean; }) {
    const effects = jukebox.effects ?? [];
    const effectsVolume = jukebox.effectsVolume ?? 1;
    return <View style={{ gap: 10 }}>
        <Text variant="text-sm/bold" color="text-muted">{`SOUND EFFECTS (${effects.length})`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {effects.map(effect => (
                <Button
                    key={effect.path}
                    size="md"
                    variant="secondary"
                    style={{ flexGrow: 1, flexBasis: "30%" }}
                    text={effect.name.length > 16 ? `${effect.name.slice(0, 15)}…` : effect.name}
                    onPress={() => playEffect(effect, !!state.micOpen)}
                    onLongPress={() => removeEffect(effect)}
                />
            ))}
            <Button size="md" variant="primary" style={{ flexGrow: 1, flexBasis: "30%" }} text="+ Add" onPress={importEffect} />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
            {(state.effectsPlaying ?? 0) > 0 && <Button style={{ flex: 1 }} size="sm" variant="destructive" text="Stop sounds" onPress={() => {
                native("deltacord.jukebox.stopEffects").catch(fail);
            }} />}
            {inSheet && <Button style={{ flex: 1 }} size="sm" variant="secondary" text={`Effects ${Math.round(effectsVolume * 100)}%`} onPress={() => {
                const i = VOLUMES.findIndex(v => v >= effectsVolume - 0.001);
                jukebox.effectsVolume = VOLUMES[(i + 1) % VOLUMES.length] ?? 1;
                applySettings();
            }} />}
        </View>
        <Text variant="text-xs/medium" color="text-muted">
            {effects.length
                ? `Tap one to play it through your mic, on top of any music. Long-press to remove.${inSheet ? "" : " Short sounds up to 5 MB."}`
                : "Add short sounds (up to 5 MB) to play through your mic with one tap."}
        </Text>
    </View>;
}

/** Plays the list from [song] on, with shuffle and repeat. */
function play(song: Song) {
    applySettings();
    const songs = jukebox.songs ?? [];
    const start = Math.max(0, songs.findIndex(s => s.path === song.path));
    native("deltacord.jukebox.queue", JSON.stringify(songs.map(s => s.path)), start, jukebox.shuffle ?? false, jukebox.repeat ?? "off")
        // An older module plays one song at a time.
        .catch(() => native("deltacord.jukebox.play", song.path, (jukebox.repeat ?? "off") === "one").catch(fail));
}

/** Plays every song, from the top (or mixed up with shuffle). */
function playAll() {
    const songs = jukebox.songs ?? [];
    if (!songs.length) return say("Add some songs first");
    play(songs[0]);
}

const control = (method: string, ...args: any[]) => native(method, ...args).catch(() => say("That needs Deltacord module 1.30.0. Update it in the Manager.", true));

function setMode(repeat: Repeat, shuffle: boolean) {
    jukebox.repeat = repeat;
    jukebox.shuffle = shuffle;
    control("deltacord.jukebox.mode", repeat, shuffle);
}

/** A value with − and + buttons. */
function Stepper({ label, value, step, min, max, onChange, sub }: { label: string; value: number; step: number; min: number; max: number; onChange: (v: number) => void; sub?: string; }) {
    const set = (v: number) => onChange(Math.round(Math.min(max, Math.max(min, v)) * 100) / 100);
    return <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text variant="text-md/semibold" style={{ flex: 1 }}>{label}</Text>
            <Button size="sm" variant="secondary" text="−" onPress={() => set(value - step)} disabled={value <= min} />
            <Text variant="text-md/bold" style={{ minWidth: 52, textAlign: "center" }}>{`${Math.round(value * 100)}%`}</Text>
            <Button size="sm" variant="secondary" text="+" onPress={() => set(value + step)} disabled={value >= max} />
        </View>
        {sub && <Text variant="text-xs/medium" color="text-muted">{sub}</Text>}
    </View>;
}

/** Skip, jump, pause and stop. */
function Transport({ state, refresh }: { state: State; refresh: () => void; }) {
    const after = () => refresh();
    const many = (state.queueLength ?? 1) > 1 || (jukebox.repeat ?? "off") === "all";
    return <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
            <Button style={{ flex: 1 }} size="md" variant="secondary" text="⏮" onPress={() => control("deltacord.jukebox.previous").then(after)} />
            <Button style={{ flex: 1 }} size="md" variant="secondary" text="−10s" onPress={() => control("deltacord.jukebox.seek", -10, true).then(after)} />
            <Button style={{ flex: 1.3 }} size="md" variant="primary" text={state.paused ? "▶" : "❚❚"} onPress={() => native("deltacord.jukebox.pause", !state.paused).then(after, fail)} />
            <Button style={{ flex: 1 }} size="md" variant="secondary" text="+10s" onPress={() => control("deltacord.jukebox.seek", 10, true).then(after)} />
            <Button style={{ flex: 1 }} size="md" variant="secondary" text="⏭" disabled={!many} onPress={() => control("deltacord.jukebox.next").then(after)} />
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
            <Button style={{ flex: 1 }} size="sm" variant="secondary" text="Restart" onPress={() => control("deltacord.jukebox.seek", 0, false).then(after)} />
            <Button style={{ flex: 1 }} size="sm" variant="destructive" text="Stop" onPress={() => native("deltacord.jukebox.stop").then(after, fail)} />
        </View>
    </View>;
}

/** Repeat, shuffle and play all. */
function Modes() {
    const repeat = jukebox.repeat ?? "off";
    const shuffle = jukebox.shuffle ?? false;
    return <View style={{ flexDirection: "row", gap: 6 }}>
        <Button style={{ flex: 1 }} size="sm" variant={repeat === "off" ? "secondary" : "primary"} text={REPEAT_LABEL[repeat]}
            onPress={() => setMode(REPEATS[(REPEATS.indexOf(repeat) + 1) % REPEATS.length], shuffle)} />
        <Button style={{ flex: 1 }} size="sm" variant={shuffle ? "primary" : "secondary"} text={shuffle ? "Shuffle: on" : "Shuffle: off"}
            onPress={() => setMode(repeat, !shuffle)} />
        <Button style={{ flex: 1 }} size="sm" variant="secondary" text="Play all" onPress={playAll} />
    </View>;
}

/** Backwards, speed, record stop and sound effects. */
function FunPad({ state, inSheet, refresh }: { state: State; inSheet: boolean; refresh: () => void; }) {
    const fun = jukebox.fun ?? {};
    const speed = fun.speed ?? 1;
    const speedIndex = Math.max(0, SPEEDS.findIndex(([v]) => v === speed));
    const anySound = SOUNDS.some(([key]) => fun[key]);
    const anything = anySound || fun.reverse || speed !== 1 || fun.voiceToo;
    const toggle = (key: Sound | "reverse" | "voiceToo") => setFun({ [key]: !fun[key] });
    const chip = (key: Sound | "reverse", label: string) =>
        <Button key={key} size="sm" variant={fun[key] ? "primary" : "secondary"} text={label} onPress={() => toggle(key)} />;
    return <TableRowGroup title="Fun">
        <View style={{ padding: 12, gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
                <Button style={{ flex: 1 }} size="sm" variant={fun.reverse ? "primary" : "secondary"} text={fun.reverse ? "Backwards: on" : "Backwards"} onPress={() => toggle("reverse")} />
                <Button style={{ flex: 1 }} size="sm" variant={speed !== 1 ? "primary" : "secondary"} text={`Speed ${SPEEDS[speedIndex][1]}`}
                    onPress={() => setFun({ speed: SPEEDS[(speedIndex + 1) % SPEEDS.length][0] })} />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {SOUNDS.map(([key, label]) => chip(key, label))}
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
                <Button style={{ flex: 1 }} size="sm" variant={fun.voiceToo ? "primary" : "secondary"} text={fun.voiceToo ? "On my voice too" : "Music only"} onPress={() => toggle("voiceToo")} />
                {state.playing && !state.paused && <Button style={{ flex: 1 }} size="sm" variant="secondary" text="Record stop"
                    onPress={() => native("deltacord.jukebox.brake").then(refresh, fail)} />}
                {anything && <Button style={{ flex: 1 }} size="sm" variant="destructive" text="Clear all" onPress={() => {
                    jukebox.fun = {};
                    applyFx();
                }} />}
            </View>
            <Text variant="text-xs/medium" color="text-muted">{[
                state.preparing ? "Getting the song ready to play backwards…" : "",
                fun.voiceToo && anySound
                    ? state.micOpen ? "Your voice has the effects on it too, even with no music." : "Your voice gets the effects too once you're in a call."
                    : "",
                !inSheet && !state.preparing ? "Mix as many as you like. Backwards starts the song again from its end (songs up to four minutes). Speed and backwards work on the sound effects pad too. Record stop winds the song down like a turntable losing power." : "",
            ].filter(Boolean).join(" ")}</Text>
        </View>
    </TableRowGroup>;
}

function removeSong(song: Song) {
    openAlert("deltacord-jukebox-remove", <AlertModal
        title={`Remove ${song.name}?`}
        content="It's deleted from Deltacord. The file you imported it from stays where it was."
        actions={<AlertActions>
            <AlertActionButton text="Remove" variant="destructive" onPress={() => {
                native("deltacord.jukebox.remove", song.path).catch(() => { });
                jukebox.songs = (jukebox.songs ?? []).filter(s => s.path !== song.path);
            }} />
            <AlertActionButton text="Cancel" variant="secondary" />
        </AlertActions>}
    />);
}

/** Everyone who wants the newest state (just the Now playing line, which shows the time). */
const listeners = new Set<(state: State) => void>();

/**
 * What decides how the page looks, apart from the song's time. The page only redraws when this
 * changes: redrawing it every moment for the clock interrupted scrolling.
 */
const shapeOf = (s: State | null | undefined) => s ? JSON.stringify([s.path, !!s.playing, !!s.paused, !!s.micOpen, s.micRate, s.error, (s.effectsPlaying ?? 0) > 0, s.duration, s.queueLength, s.queueIndex, !!s.preparing, !!s.reverse]) : String(s);

/** The Now playing row: the only part that changes every moment (its clock). */
function NowPlaying({ initial, name }: { initial: State; name?: string; }) {
    const [state, setState] = useState(initial);
    useEffect(() => {
        listeners.add(setState);
        return () => void listeners.delete(setState);
    }, []);
    const active = !!state.playing;
    return <TableRowGroup title="Now playing">
        <TableRow
            label={active ? (name ?? "A song") : "Nothing"}
            subLabel={state.error
                ? `Couldn't play it: ${state.error}`
                : active
                    ? [
                        `${clock(state.position)}${state.duration ? ` / ${clock(state.duration)}` : ""}`,
                        state.paused ? "paused" : "",
                        (state.queueLength ?? 0) > 1 ? `song ${(state.queueIndex ?? 0) + 1} of ${state.queueLength}` : "",
                        (jukebox.repeat ?? "off") === "one" ? "repeating" : (jukebox.repeat ?? "off") === "all" ? "repeat all" : "",
                        jukebox.shuffle ? "shuffled" : "",
                        state.ducking ? "lowered while you talk" : "",
                        state.preparing ? "getting it ready backwards" : state.reverse ? "backwards" : "",
                        state.speed && state.speed !== 1 ? `${state.speed}×` : "",
                    ].filter(Boolean).join(" · ")
                    : "Tap a song below to play it"}
            icon={findAssetId("MusicIcon") ? <TableRow.Icon source={findAssetId("MusicIcon")!} /> : undefined}
        />
    </TableRowGroup>;
}

/**
 * The scroll area for the sheet. Discord's sheets move with gestures, and a normal scroll area
 * fights them (scrolling got stuck). The sheet library's own BottomSheetScrollView works with
 * them; failing that, the gesture library's ScrollView; failing that, a normal one.
 */
let sheetScroll: any;
function sheetScrollView() {
    if (sheetScroll) return sheetScroll;
    for (const [props, name] of [[["BottomSheetScrollView"], "BottomSheetScrollView"], [["ScrollView", "PanGestureHandler"], "ScrollView"]] as const) {
        try {
            const found = findByProps(...props)?.[name];
            if (found) return sheetScroll = found;
        } catch { }
    }
    return sheetScroll = ScrollView;
}

/** A page scrolls on its own; in the sheet, the sheet's own kind of scroll area. */
function Scroller({ inSheet, children }: { inSheet: boolean; children: any; }) {
    if (!inSheet) return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }}>{children}</ScrollView>;
    const SheetScroll = sheetScrollView();
    const height = Dimensions.get("window").height;
    return <SheetScroll style={{ maxHeight: height * 0.7 }} contentContainerStyle={{ paddingBottom: 24 }} nestedScrollEnabled>
        {children}
    </SheetScroll>;
}

export default function JukeboxPage({ inSheet = false }: { inSheet?: boolean; }) {
    useProxy(jukebox);
    // undefined: still asking the module; null: the module doesn't have the jukebox.
    const [state, setState] = useState<State | null | undefined>(undefined);
    /** The newest state goes to the clock; the page itself only redraws when it looks different. */
    const take = (next: State | null) => {
        if (next) listeners.forEach(l => l(next));
        setState(prev => (shapeOf(prev) === shapeOf(next) ? prev : next));
    };
    const refresh = () => nativeState().then(take);
    const [, redraw] = useState(0);

    useEffect(() => {
        const onNote = () => redraw(n => n + 1);
        noteListeners.add(onNote);
        return () => void noteListeners.delete(onNote);
    }, []);

    useEffect(() => {
        applySettings();
        applyFx();
        let alive = true;
        const tick = () => nativeState().then(next => alive && take(next));
        tick();
        const timer = setInterval(tick, 700);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, []);

    if (state === undefined) {
        return <View style={{ padding: 16 }}>
            <Text variant="text-md/medium" color="text-muted">Starting the jukebox…</Text>
        </View>;
    }
    if (state === null) {
        return <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
            <Text variant="text-md/semibold" color="text-normal">The jukebox needs Deltacord module 1.28.0 or newer.</Text>
            <Text variant="text-sm/medium" color="text-muted">Open Deltacord Manager and update the module, then restart Discord.</Text>
        </ScrollView>;
    }

    const songs = jukebox.songs ?? [];
    const current = songs.find(s => s.path === state.path);
    const active = !!state.playing;
    const volume = jukebox.volume ?? 1;
    const voice = jukebox.voice ?? 1;
    const cycleVoice = () => {
        const i = VOICES.findIndex(([v]) => v === voice);
        jukebox.voice = VOICES[(i + 1) % VOICES.length][0];
        applySettings();
    };

    const status = state.micOpen
        ? `Your mic is on in a call${state.micRate ? ` (${Math.round(state.micRate / 1000)} kHz)` : ""}. Everyone hears what plays.`
        : active
            ? "Waiting for a call. The music starts once you're in a voice call with your mic on."
            : "Join a voice call and pick something to play. Only you need Deltacord; everyone hears it.";

    return (
        <Scroller inSheet={inSheet}>
            <Stack style={{ paddingVertical: inSheet ? 12 : 24, paddingHorizontal: inSheet ? 0 : 12 }} spacing={inSheet ? 14 : 20}>
                {inSheet && <Text variant="heading-lg/extrabold">Jukebox</Text>}
                <Text variant="text-sm/medium" color="text-muted">{status}</Text>
                {note && Date.now() - note.at < 5000 && <Text variant="text-sm/semibold" color={note.bad ? "text-danger" : "text-positive"}>{note.text}</Text>}

                <NowPlaying initial={state} name={current?.name} />
                {active && <Transport state={state} refresh={refresh} />}
                <Modes />
                <Stepper label="Music volume" value={volume} step={0.1} min={0} max={2} onChange={v => {
                    jukebox.volume = v;
                    applySettings();
                }} sub={inSheet ? undefined : "How loud the music is for everyone in the call."} />

                <EffectsPad state={state} inSheet={inSheet} />
                <FunPad state={state} inSheet={inSheet} refresh={refresh} />

                <TableRowGroup title={`Songs and sounds (${songs.length})`}>
                    {songs.map(song => <TableRow
                        key={song.path}
                        label={song.name}
                        subLabel={song.path === state.path && active ? "Playing · long-press to remove" : `${(song.size / 1048576).toFixed(1)} MB · tap to play from here · long-press to remove`}
                        icon={findAssetId(song.path === state.path && active ? "SpeakerIcon" : "PlayIcon") ? <TableRow.Icon source={findAssetId(song.path === state.path && active ? "SpeakerIcon" : "PlayIcon")!} /> : undefined}
                        onPress={() => play(song)}
                        onLongPress={() => removeSong(song)}
                    />)}
                    <TableRow
                        label="Add a song or sound"
                        subLabel="MP3, M4A, OGG, WAV or FLAC, up to 60 MB"
                        icon={findAssetId("PlusSmallIcon") ? <TableRow.Icon source={findAssetId("PlusSmallIcon")!} /> : undefined}
                        onPress={importSong}
                    />
                </TableRowGroup>

                {inSheet && <Text variant="text-xs/medium" color="text-muted">Your voice, ducking, fades and more are in Deltacord settings › Jukebox.</Text>}
                {!inSheet && <Stepper label="Sound effects volume" value={jukebox.effectsVolume ?? 1} step={0.1} min={0} max={2} onChange={v => {
                    jukebox.effectsVolume = v;
                    applySettings();
                }} />}
                {!inSheet && <Stepper label="What you hear yourself" value={jukebox.hearVolume ?? 0.6} step={0.1} min={0} max={1.5} onChange={v => {
                    jukebox.hearVolume = v;
                    applySettings();
                }} sub="Only on your phone; the call hears the music volume above." />}
                {!inSheet && <TableRowGroup title="How it sounds">
                    <TableRow
                        label="Your voice"
                        subLabel="Tap to change."
                        trailing={<TableRow.TrailingText text={VOICES.find(([v]) => v === voice)?.[1] ?? "Mix with my voice"} />}
                        onPress={cycleVoice}
                    />
                    <TableSwitchRow
                        label="Hear it myself"
                        subLabel="Plays it quietly on your phone too."
                        value={jukebox.hear ?? true}
                        onValueChange={(v: boolean) => {
                            jukebox.hear = v;
                            applySettings();
                        }}
                    />
                    {!inSheet && <TableSwitchRow
                        label="Button in calls"
                        subLabel={`A Jukebox button next to the soundboard button in voice calls. ${buttonStatus()}`}
                        value={jukebox.button ?? true}
                        onValueChange={(v: boolean) => void (jukebox.button = v)}
                    />}
                    <TableSwitchRow
                        label="Lower the music when I talk"
                        subLabel="The music dips under your voice and comes back up when you stop."
                        value={jukebox.duck ?? false}
                        onValueChange={(v: boolean) => {
                            jukebox.duck = v;
                            applySettings();
                        }}
                    />
                    <TableSwitchRow
                        label="Fade in and out"
                        subLabel="Songs fade in when they start, and fade out when you stop them."
                        value={jukebox.fade ?? true}
                        onValueChange={(v: boolean) => {
                            jukebox.fade = v;
                            applySettings();
                        }}
                    />
                </TableRowGroup>}

                {!inSheet && <Text variant="text-xs/medium" color="text-muted">
                    Music sounds best with Noise Suppression off (Discord's Voice settings), since it's made to filter out anything that isn't a voice. Please only play things you're allowed to share, and be kind to the people in your call.
                </Text>}
            </Stack>
        </Scroller>
    );
}
