import { useProxy } from "@core/vendetta/storage";
import { findAssetId } from "@lib/api/assets";
import { openAlert } from "@lib/ui/alerts";
import { AlertActionButton, AlertActions, AlertModal, Stack, TableRow, TableRowGroup, Text } from "@metro/common/components";
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";

import { accountSettings, addAnotherAccount, canSwitch, currentUser, forgetAccount, saveCurrentAccount, SavedAccount, savedAccounts, switchTo, vaultAvailable } from "./accounts";

const ago = (ms: number) => {
    if (!ms) return "";
    const days = Math.floor((Date.now() - ms) / 86_400_000);
    return days < 1 ? "saved today" : days === 1 ? "saved yesterday" : `saved ${days} days ago`;
};

export default function AccountsPage() {
    useProxy(accountSettings);
    // undefined: still checking; null: the module is too old.
    const [accounts, setAccounts] = useState<SavedAccount[] | null | undefined>(undefined);
    const [message, setMessage] = useState<{ text: string; bad?: boolean; }>();
    const [busy, setBusy] = useState(false);
    const me = currentUser();

    const load = async () => {
        if (!(await vaultAvailable())) return setAccounts(null);
        setAccounts(await savedAccounts());
    };
    useEffect(() => void load(), []);

    const run = async (work: () => Promise<unknown>, done?: string) => {
        setBusy(true);
        try {
            await work();
            if (done) setMessage({ text: done });
        } catch (e) {
            setMessage({ text: String((e as Error)?.message ?? e), bad: true });
        } finally {
            setBusy(false);
            load();
        }
    };

    if (accounts === undefined) {
        return <Text variant="text-md/medium" color="text-muted" style={{ padding: 16 }}>Looking for your accounts…</Text>;
    }
    if (accounts === null) {
        return <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
            <Text variant="text-md/semibold">Switching accounts needs Deltacord module 1.32.0 or newer.</Text>
            <Text variant="text-sm/medium" color="text-muted">Open Deltacord Manager and update the module, then restart Discord.</Text>
        </ScrollView>;
    }

    const meSaved = !!me && accounts.some(a => a.id === String(me.id));
    const others = accounts.filter(a => a.id !== String(me?.id));
    const switchable = canSwitch();

    const confirmForget = (account: SavedAccount) => openAlert("deltacord-forget-account", <AlertModal
        title={`Forget ${account.name}?`}
        content="Its login is deleted from this phone. You stay logged in if it's the account you're using now, and you can add it again any time."
        actions={<AlertActions>
            <AlertActionButton text="Forget" variant="destructive" onPress={() => run(() => forgetAccount(account.id), `Forgot ${account.name}`)} />
            <AlertActionButton text="Cancel" variant="secondary" />
        </AlertActions>}
    />);

    const confirmAdd = () => openAlert("deltacord-add-account", <AlertModal
        title="Add another account?"
        content={`${me ? `${me.globalName || me.username} is saved first, so you can come back to it. ` : ""}Discord then shows its login screen. Log in with the other account and it's saved here too.`}
        actions={<AlertActions>
            <AlertActionButton text="Go to login" variant="primary" onPress={() => run(addAnotherAccount)} />
            <AlertActionButton text="Cancel" variant="secondary" />
        </AlertActions>}
    />);

    const row = (account: SavedAccount, isMe: boolean) => <TableRow
        key={account.id}
        label={account.name}
        subLabel={isMe ? "Using now" : ago(account.savedAt)}
        icon={account.avatar ? <TableRow.Icon source={{ uri: account.avatar }} /> : undefined}
        trailing={isMe ? undefined : <TableRow.TrailingText text="Switch" />}
        disabled={busy || (!isMe && !switchable)}
        onPress={isMe ? undefined : () => run(() => switchTo(account.id))}
        onLongPress={() => confirmForget(account)}
    />;

    return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }}>
        <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={20}>
            <Text variant="text-sm/medium" color="text-muted">
                Switch between your Discord accounts without logging in again. Logins are kept encrypted on this phone only, and never in backups.
            </Text>
            {message && <Text variant="text-sm/semibold" color={message.bad ? "text-danger" : "text-positive"}>{message.text}</Text>}
            {!switchable && <Text variant="text-sm/semibold" color="text-danger">
                This version of Discord doesn't have a way to switch that Deltacord knows about yet. Saving still works.
            </Text>}

            <TableRowGroup title="This account">
                {me && meSaved
                    ? row(accounts.find(a => a.id === String(me.id))!, true)
                    : <TableRow
                        label={me ? String(me.globalName || me.username) : "Not logged in"}
                        subLabel={me ? "Not saved yet" : undefined}
                        trailing={me ? <TableRow.TrailingText text="Save" /> : undefined}
                        disabled={!me || busy}
                        onPress={() => run(saveCurrentAccount, "Saved")}
                    />}
            </TableRowGroup>

            <TableRowGroup title={`Other accounts (${others.length})`}>
                {others.map(a => row(a, false))}
                <TableRow
                    label="Add another account"
                    subLabel="Opens Discord's login screen; this one stays saved"
                    icon={findAssetId("PlusSmallIcon") ? <TableRow.Icon source={findAssetId("PlusSmallIcon")!} /> : undefined}
                    disabled={busy || !me}
                    onPress={confirmAdd}
                />
            </TableRowGroup>

            <Text variant="text-xs/medium" color="text-muted">
                Long-press an account to forget it. Logging out from Discord's settings ends that login, so switch here instead of logging out, or the saved one stops working and you'll need to add it again.
            </Text>
        </Stack>
    </ScrollView>;
}
