/**
 * Deltacord's own startup work, around Bunny's:
 * - initDeltacordEarly(): first thing (crash-loop guard, extras),
 * - initDeltacordLate(): once plugins are up (crash notice, automatic backup).
 */
import { openAlert } from "@lib/ui/alerts";
import { AlertActionButton, AlertActions, AlertModal } from "@metro/common/components";
import { BundleUpdaterManager } from "@lib/api/native/modules";
import { settings } from "@lib/api/settings";

import { autoBackupIfDue } from "./backup";
import { disableSuspect, initCrashGuard, takeCrashNotice } from "./crashguard";
import { isFeatureOn, markReady } from "./breadcrumbs";
import { initExtras } from "./extras";
import { markGuardDecided, startingInSafeMode } from "./safeModeGate";
import { ensureThemeFontAtStartup } from "./themeFont";
import { getCurrentTheme } from "@lib/addons/themes";

export async function initDeltacordEarly() {
    // Your replacements for Discord's sounds: hooked before Discord prepares any sound.
    try {
        if (!settings.safeMode?.enabled) require("./discordSounds").patchDiscordSounds();
        // Hide anything: notice Discord's parts as they load (and hide the ones you chose).
        if (!settings.safeMode?.enabled) require("./hideThings").startHideThings();
        // Safety nets around parts of Discord that can break by themselves (its pop-ups).
        require("./safeSurfaces").startSafeSurfaces();
        // Visits from the side of the screen (Extras > Visits).
        if (!settings.safeMode?.enabled) require("./visitor").startVisitorLayer();
        // The Jukebox button in voice call controls.
        if (!settings.safeMode?.enabled) require("./jukeboxButton").startJukeboxButton();
    } catch (e) {
        console.error("[Deltacord] Couldn't set up Discord's sounds", e);
    }
    try {
        if (isFeatureOn("crashguard")) await initCrashGuard();
        else markGuardDecided();
    } catch (e) {
        console.error("[Deltacord] Crash guard failed to start", e);
    }
    try {
        // Safe Mode: none of the extras either.
        if (!isFeatureOn("extras") || await startingInSafeMode()) return;
        return initExtras();
    } catch (e) {
        console.error("[Deltacord] Extras failed to start", e);
    }
}

function leaveSafeMode() {
    settings.safeMode = { ...settings.safeMode, enabled: false };
    setTimeout(() => BundleUpdaterManager.reload(), 400);
}

async function showCrashNotice() {
    const notice = await takeCrashNotice();
    if (!notice) return;
    const suspect = notice.lastCrash?.suspect;

    if (notice.autoSafeMode) {
        openAlert(
            "deltacord-auto-safe-mode",
            <AlertModal
                title="Started in Safe Mode"
                content={`Deltacord closed or got stuck twice in a row while opening, so plugins and Deltacord's extras are switched off for now.${suspect ? `\n\nIt looks like the plugin "${suspect.name}" caused it.` : ""}`}
                actions={<AlertActions>
                    {suspect && <AlertActionButton
                        text={`Turn off "${suspect.name}" and restart`}
                        variant="primary"
                        onPress={() => {
                            disableSuspect(suspect);
                            leaveSafeMode();
                        }}
                    />}
                    <AlertActionButton text="Restart normally" variant="secondary" onPress={leaveSafeMode} />
                    <AlertActionButton text="Stay in Safe Mode" variant="secondary" />
                </AlertActions>}
            />
        );
    } else if (suspect) {
        openAlert(
            "deltacord-crash-suspect",
            <AlertModal
                title="Discord closed unexpectedly"
                content={`Last time, the plugin "${suspect.name}" crashed it. Turn that plugin off?`}
                actions={<AlertActions>
                    <AlertActionButton text="Turn it off" variant="destructive" onPress={() => disableSuspect(suspect)} />
                    <AlertActionButton text="Keep it" variant="secondary" />
                </AlertActions>}
            />
        );
    }
}

export function initDeltacordLate() {
    markReady();
    // Avatars and banners: Deltacord's cropper (Discord's doesn't open in the patched Android
    // app). On iPhone Discord's own cropper works, and ours needs the Android module.
    try {
        if (require("@lib/api/native/bridge").hasNativeBridge()) require("./cropper").patchCropper();
    } catch (e) {
        console.error("[Deltacord] Couldn't set up the image cropper", e);
    }
    // The animated dark world was removed: switch it off for modules that still draw it (they
    // read this file; an old "on" would keep it running).
    try {
        require("@lib/api/native/modules").NativeFileModule.writeFile(
            "documents", "pyoncord/deltacord-world.json", JSON.stringify({ on: false }), "utf8",
        )?.catch?.(() => { });
    } catch { }
    // Deltacord Manager can check on Deltacord and change things (see managerLink.ts).
    try {
        require("./managerLink").startManagerLink();
    } catch (e) {
        console.error("[Deltacord] Couldn't start the Manager link", e);
    }
    // A launch that got stuck is reported quietly: Doctor > Copy report has the details.
    if (isFeatureOn("crashguard")) showCrashNotice().catch(e => console.error("[Deltacord] Crash notice failed", e));
    // A newer module (the part only the Manager can update): offer to update it.
    setTimeout(() => {
        require("./moduleUpdate").checkModuleUpdate().catch((e: unknown) => console.warn("[Deltacord] Module update check failed", e));
    }, 8000);
    // Give Deltacord's themes their font (not during Safe Mode, when the theme is off anyway).
    if (isFeatureOn("fontsync") && isFeatureOn("theme") && !settings.safeMode?.enabled) ensureThemeFontAtStartup(getCurrentTheme()?.id);
    // A quiet safety net, well after startup so it never slows Discord down.
    setTimeout(() => void autoBackupIfDue(), 90_000);

    // Smooth screen transitions in Discord, and the startup setting for the module.
    try {
        const anim = require("./animations");
        anim.startTransitions();
        anim.saveForModule();
    } catch (e) {
        console.error("[Deltacord] Animations couldn't start", e);
    }

    // Saves an account just added with the account switcher, and keeps saved logins fresh.
    setTimeout(() => void require("./accounts").syncCurrentAccount(), 20_000);
    // Flair (name colours, tags, decorations) on chat rows, from the list on GitHub.
    try {
        require("./flair").startFlair();
    } catch (e) {
        console.error("[Deltacord] Flair couldn't start", e);
    }
    // Now and then, a [[Specil Deal]] for Susie (Extras > Susie ads).
    require("./susieAd").maybeShowSusieAd();
    // A friends list saved once a day, for if you ever lose this account.
    setTimeout(() => void require("./friendsBackup").autoSaveFriends(), 45_000);

    // The same kind of check for visits (visitor-selftest).
    setTimeout(async () => {
        try {
            const fs = require("@lib/api/native/fs");
            if (!(await fs.fileExists("visitor-selftest"))) return;
            await fs.removeFile("visitor-selftest");
            let result: unknown;
            try {
                result = await require("./visitor").visitorSelfTest();
            } catch (e) {
                result = { error: String((e as Error)?.message ?? e) };
            }
            await fs.writeFile("visitor-selftest-result.json", JSON.stringify(result, null, 1));
        } catch (e) {
            console.error("[Deltacord] Visit self-test failed", e);
        }
    }, 15_000);

    // A jukebox check, asked for by leaving a file named jukebox-selftest (used by Deltacord's
    // own emulator test). The answer goes in jukebox-selftest-result.json.
    setTimeout(async () => {
        try {
            const fs = require("@lib/api/native/fs");
            if (!(await fs.fileExists("jukebox-selftest"))) return;
            await fs.removeFile("jukebox-selftest");
            let result: unknown;
            try {
                result = await require("@lib/api/native/bridge").callNative("deltacord.jukebox.selfTest");
            } catch (e) {
                result = { error: String((e as Error)?.message ?? e) };
            }
            await fs.writeFile("jukebox-selftest-result.json", JSON.stringify(result, null, 1));
        } catch (e) {
            console.error("[Deltacord] Jukebox self-test failed", e);
        }
    }, 15_000);
}
