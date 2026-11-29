/**
 * Deltacord's account switcher: keeps the accounts you've used on this phone, so you can hop
 * between them without typing passwords again.
 *
 * Logins are kept by the module, encrypted with a key in Android's keystore (see the module's
 * AccountVault). Nothing here keeps a login in plain storage; it only passes through on its way
 * to Discord.
 */
import { createMMKVBackend, createStorage, wrapSync } from "@core/vendetta/storage";
import { callNative } from "@lib/api/native/bridge";
import { FluxDispatcher } from "@metro/common";
import { findByProps, findByStoreNameLazy } from "@metro/wrappers";

const AuthenticationStore = findByStoreNameLazy("AuthenticationStore");
const UserStore = findByStoreNameLazy("UserStore");

export interface SavedAccount {
    id: string;
    name: string;
    avatar: string;
    savedAt: number;
}

export const accountSettings = wrapSync(createStorage<{
    /** "Add another account" was pressed: save the next account that logs in. */
    adding?: boolean;
}>(createMMKVBackend("DELTACORD_ACCOUNTS")));

export async function savedAccounts(): Promise<SavedAccount[]> {
    const raw = await callNative("deltacord.accounts.list");
    try {
        return JSON.parse(String(raw ?? "[]"));
    } catch {
        return [];
    }
}

/** Is the module new enough to keep accounts? */
export async function vaultAvailable() {
    try {
        await callNative("deltacord.accounts.list");
        return true;
    } catch {
        return false;
    }
}

export function currentUser() {
    try {
        return UserStore.getCurrentUser?.() ?? null;
    } catch {
        return null;
    }
}

const nameOf = (user: any) => String(user?.globalName || user?.username || "Account");
function avatarOf(user: any): string {
    try {
        const url = user?.getAvatarURL?.(undefined, 64, false);
        return typeof url === "string" ? url : url?.uri ?? "";
    } catch {
        return "";
    }
}

/** Saves (or refreshes) the account you're logged into now. */
export async function saveCurrentAccount() {
    const user = currentUser();
    const token = AuthenticationStore.getToken?.();
    if (!user?.id || !token) throw new Error("You aren't logged in");
    await callNative("deltacord.accounts.save", String(user.id), nameOf(user), avatarOf(user), String(token));
}

/** Discord's own way of switching to another login, where this version has it. */
function switcher(): ((token: string) => unknown) | undefined {
    for (const name of ["switchAccountToken", "loginToken"]) {
        try {
            const mod = findByProps(name);
            if (typeof mod?.[name] === "function") return (token: string) => mod[name](token);
        } catch { }
    }
    return undefined;
}

export const canSwitch = () => !!switcher();

export async function switchTo(id: string) {
    const current = currentUser();
    if (current?.id === id) return;
    const go = switcher();
    if (!go) throw new Error("This version of Discord doesn't have a way to switch that Deltacord knows about");
    // The account you're leaving stays saved, with its newest login.
    if (current?.id) await saveCurrentAccount().catch(() => { });
    const token = await callNative("deltacord.accounts.login", id);
    await go(String(token));
}

/**
 * Goes to Discord's login screen without logging out properly (which would end that login on
 * Discord's side and make the saved one stop working). The account you log into next is saved.
 */
export async function addAnotherAccount() {
    await saveCurrentAccount();
    accountSettings.adding = true;
    FluxDispatcher.dispatch({ type: "LOGOUT", isSwitchingAccount: true });
}

export async function forgetAccount(id: string) {
    await callNative("deltacord.accounts.remove", id);
}

/**
 * Once Discord is up: saves the account just added, and keeps a saved account's login fresh
 * (Discord sometimes gives out a new one).
 */
export async function syncCurrentAccount() {
    try {
        const user = currentUser();
        if (!user?.id || !AuthenticationStore.getToken?.()) return;
        const saved = await savedAccounts();
        if (accountSettings.adding || saved.some(a => a.id === String(user.id))) {
            await saveCurrentAccount();
            accountSettings.adding = false;
        }
    } catch { }
}
