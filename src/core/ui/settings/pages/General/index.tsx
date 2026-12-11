import { isSafeMode, toggleSafeMode } from "@core/debug/safeMode";
import { Strings } from "@core/i18n";
import { PyoncordIcon } from "@core/ui/settings";
import AccountsPage from "@core/deltacord/AccountsPage";
import AnimationsPage from "@core/deltacord/AnimationsPage";
import BackupPage from "@core/deltacord/BackupPage";
import DoctorPage from "@core/deltacord/DoctorPage";
import ExtrasPage from "@core/deltacord/ExtrasPage";
import FlairPage from "@core/deltacord/FlairPage";
import FriendsBackupPage from "@core/deltacord/FriendsBackupPage";
import JukeboxPage from "@core/deltacord/JukeboxPage";
import ProfilesPage from "@core/deltacord/profiles/ProfilesPage";
import LogBrowser from "@core/plugins/deltalogger/browser";
import { TweaksSettings } from "@core/plugins/tweaks";
import About from "@core/ui/settings/pages/General/About";
import { useProxy } from "@core/vendetta/storage";
import { findAssetId } from "@lib/api/assets";
import { getDebugInfo } from "@lib/api/debug";
import { BundleUpdaterManager } from "@lib/api/native/modules";
import { settings } from "@lib/api/settings";
import { openAlert } from "@lib/ui/alerts";
import { DISCORD_SERVER, GITHUB } from "@lib/utils/constants";
import { NavigationNative } from "@metro/common";
import { AlertActionButton, AlertActions, AlertModal, Stack, TableRow, TableRowGroup, TableSwitchRow } from "@metro/common/components";
import { Linking, ScrollView } from "react-native";

export default function General() {
    useProxy(settings);

    const debugInfo = getDebugInfo();
    const navigation = NavigationNative.useNavigation();

    return (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }}>
            <Stack style={{ paddingVertical: 24, paddingHorizontal: 12 }} spacing={24}>
                <TableRowGroup title={Strings.INFO}>
                    <TableRow
                        label={Strings.BUNNY}
                        icon={<TableRow.Icon source={{ uri: PyoncordIcon }} />}
                        trailing={<TableRow.TrailingText text={debugInfo.bunny.version} />}
                    />
                    <TableRow
                        label={"Discord"}
                        icon={<TableRow.Icon source={findAssetId("ClydeIcon")!} />}
                        trailing={<TableRow.TrailingText text={`${debugInfo.discord.version} (${debugInfo.discord.build})`} />}
                    />
                    <TableRow
                        arrow
                        label={Strings.ABOUT}
                        icon={<TableRow.Icon source={findAssetId("CircleInformationIcon-primary")!} />}
                        onPress={() => navigation.push("BUNNY_CUSTOM_PAGE", {
                            title: Strings.ABOUT,
                            render: () => <About />,
                        })}
                    />
                </TableRowGroup>
                <TableRowGroup title="Deltacord">
                    {([
                        ["Deltalogger", "Every deleted and edited message it kept, searchable.", "TrashIcon", "Deltalogger", () => <LogBrowser />],
                        ["Tweaks", "No tracking, hide gift buttons, silent typing and more.", "SettingsIcon", "Tweaks", () => <TweaksSettings />],
                        ["Accounts", "Switch between your Discord accounts.", "UserCircleIcon", "Accounts", () => <AccountsPage />],
                        ["Friends backup", "Keep a list of your friends and servers in case you lose an account.", "FriendsIcon", "Friends backup", () => <FriendsBackupPage />],
                        ["Profiles", "Save and switch between profiles, everywhere or per server.", "UserIcon", "Profiles", () => <ProfilesPage />],
                        ["Jukebox", "Play music and sounds through your mic in voice calls.", "MusicIcon", "Jukebox", () => <JukeboxPage />],
                        ["Extras", "Text blips, save sound and ★ Saved toasts.", "StarIcon", "Extras", () => <ExtrasPage />],
                        ["My flair", "A name colour, a tag and an avatar decoration other Deltacord users see.", "StarIcon", "My flair", () => <FlairPage />],
                        ["Animations", "Smooth screens, theme cross-fades, a drifting background and more.", "SparklesIcon", "Animations", () => <AnimationsPage />],
                        ["Backup & restore", "Save or move your plugins, themes and settings.", "DownloadIcon", "Backup & restore", () => <BackupPage />],
                        ["Doctor", "Check that everything's working and copy a report.", "WrenchIcon", "Doctor", () => <DoctorPage />],
                    ] as const).map(([label, subLabel, iconName, title, render]) => (
                        <TableRow
                            key={label}
                            arrow
                            label={label}
                            subLabel={subLabel}
                            icon={findAssetId(iconName) ? <TableRow.Icon source={findAssetId(iconName)!} /> : undefined}
                            onPress={() => navigation.push("BUNNY_CUSTOM_PAGE", { title, render })}
                        />
                    ))}
                </TableRowGroup>
                <TableRowGroup title={Strings.LINKS}>
                    <TableRow
                        arrow={true}
                        label={Strings.DISCORD_SERVER}
                        icon={<TableRow.Icon source={findAssetId("ClydeIcon")!} />}
                        onPress={() => Linking.openURL(DISCORD_SERVER)}
                    />
                    <TableRow
                        arrow={true}
                        label={Strings.GITHUB}
                        icon={<TableRow.Icon source={findAssetId("img_account_sync_github_white")!} />}
                        onPress={() => Linking.openURL(GITHUB)}
                    />
                </TableRowGroup>
                <TableRowGroup title={Strings.ACTIONS}>
                    <TableRow
                        label={Strings.RELOAD_DISCORD}
                        icon={<TableRow.Icon source={findAssetId("RetryIcon")!} />}
                        onPress={() => BundleUpdaterManager.reload()}
                    />
                    <TableSwitchRow
                        label={Strings.SAFE_MODE}
                        subLabel={settings.safeMode?.enabled ? Strings.RELOAD_IN_NORMAL_MODE_DESC : Strings.RELOAD_IN_SAFE_MODE_DESC}
                        icon={<TableRow.Icon source={findAssetId("ShieldIcon")!} />}
                        value={isSafeMode()}
                        onValueChange={(to: boolean) => {
                            toggleSafeMode({ to, reload: false });
                            openAlert(
                                "bunny-reload-safe-mode",
                                <AlertModal
                                    title="Reload now?"
                                    content={!to ? "All add-ons will load normally." : "All add-ons will be temporarily disabled upon reload."}
                                    actions={<AlertActions>
                                        <AlertActionButton
                                            text="Reload Now"
                                            variant="destructive"
                                            onPress={() => BundleUpdaterManager.reload()}
                                        />
                                        <AlertActionButton text="Later" variant="secondary" />
                                    </AlertActions>}
                                />
                            );
                        }}
                    />
                    <TableSwitchRow
                        label={Strings.DEVELOPER_SETTINGS}
                        icon={<TableRow.Icon source={findAssetId("WrenchIcon")!} />}
                        value={settings.developerSettings}
                        onValueChange={(v: boolean) => {
                            settings.developerSettings = v;
                        }}
                    />
                </TableRowGroup>
                <TableRowGroup title={Strings.MISCELLANEOUS}>
                    <TableSwitchRow
                        label={Strings.SETTINGS_ACTIVATE_DISCORD_EXPERIMENTS}
                        subLabel={Strings.SETTINGS_ACTIVATE_DISCORD_EXPERIMENTS_DESC}
                        icon={<TableRow.Icon source={findAssetId("WrenchIcon")!} />}
                        value={settings.enableDiscordDeveloperSettings}
                        onValueChange={(v: boolean) => {
                            settings.enableDiscordDeveloperSettings = v;
                        }}
                    />
                </TableRowGroup>
            </Stack>
        </ScrollView>
    );
}
