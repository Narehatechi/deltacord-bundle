import { formatString, Strings } from "@core/i18n";
import AddonPage from "@core/ui/components/AddonPage";
import ThemeCard from "@core/ui/settings/pages/Themes/ThemeCard";
import { openThemeEditor } from "@core/ui/settings/pages/Themes/ThemeEditor";
import { openThemeGallery } from "@core/ui/settings/pages/Themes/ThemeGallery";
import { themeFromCode } from "@lib/addons/themes/custom";
import { showToast } from "@lib/ui/toasts";
import { useProxy } from "@core/vendetta/storage";
import { getCurrentTheme, installTheme, saveCustomTheme, themes, VdThemeInfo } from "@lib/addons/themes";
import { colorsPref } from "@lib/addons/themes/colors/preferences";
import { updateBunnyColor } from "@lib/addons/themes/colors/updater";
import { Author } from "@lib/addons/types";
import { findAssetId } from "@lib/api/assets";
import { settings } from "@lib/api/settings";
import { useObservable } from "@lib/api/storage";
import { NavigationNative } from "@metro/common";
import { ActionSheet, BottomSheetTitleHeader, Button, TableRowGroup, TableRowIcon, TableSwitchRow, TableRow, TableRadioGroup, TableRadioRow } from "@metro/common/components";
import { View } from "react-native";

export default function Themes() {
    useProxy(settings);
    useProxy(themes);

    return (
        <AddonPage<VdThemeInfo>
            title={Strings.THEMES}
            searchKeywords={[
                "data.name",
                "data.description",
                p => p.data.authors?.map((a: Author) => a.name).join(", ") ?? ""
            ]}
            sortOptions={{
                "Name (A-Z)": (a, b) => a.data.name.localeCompare(b.data.name),
                "Name (Z-A)": (a, b) => b.data.name.localeCompare(a.data.name)
            }}
            installAction={{
                label: "Install a theme",
                fetchFn: installTheme
            }}
            items={Object.values(themes)}
            safeModeHint={{
                message: formatString("SAFE_MODE_NOTICE_THEMES", { enabled: Boolean(settings.safeMode?.currentThemeId) }),
                footer: settings.safeMode?.currentThemeId && <Button
                    size="small"
                    text={Strings.DISABLE_THEME}
                    onPress={() => delete settings.safeMode?.currentThemeId}
                    style={{ marginTop: 8 }}
                />
            }}
            ListHeaderComponent={() => {
                const navigation = NavigationNative.useNavigation();
                return <View style={{ marginBottom: 8 }}>
                    <Button
                        size="md"
                        variant="primary"
                        text="Make your own theme"
                        icon={findAssetId("PaintPaletteIcon") ?? findAssetId("PencilIcon")}
                        onPress={() => openThemeEditor(navigation)}
                    />
                    <Button
                        size="md"
                        variant="secondary"
                        text="Theme gallery"
                        icon={findAssetId("ImageIcon") ?? findAssetId("StarIcon")}
                        style={{ marginTop: 8 }}
                        onPress={() => openThemeGallery(navigation)}
                    />
                    <Button
                        size="md"
                        variant="secondary"
                        text="Paste a theme code"
                        icon={findAssetId("ClipboardListIcon") ?? findAssetId("CopyIcon")}
                        style={{ marginTop: 8 }}
                        onPress={pasteThemeCode}
                    />
                </View>;
            }}
            CardComponent={ThemeCard}
            OptionsActionSheetComponent={() => {
                useObservable([colorsPref]);

                return <ActionSheet>
                    <BottomSheetTitleHeader title="Options" />
                    <View style={{ paddingVertical: 20, gap: 12 }}>
                        <TableRadioGroup
                            title="Override Theme Type"
                            defaultValue={colorsPref.type ?? "auto"}
                            hasIcons={true}
                            onChange={type => {
                                colorsPref.type = type !== "auto" ? type as "dark" | "light" : undefined;
                                getCurrentTheme()?.data && updateBunnyColor(getCurrentTheme()!.data!, { update: true });
                            }}
                        >
                            <TableRadioRow icon={<TableRowIcon source={findAssetId("RobotIcon")} />} label="Auto" value="auto" />
                            <TableRadioRow icon={<TableRowIcon source={findAssetId("ThemeDarkIcon")} />} label="Dark" value="dark" />
                            <TableRadioRow icon={<TableRowIcon source={findAssetId("ThemeLightIcon")} />} label="Light" value="light" />
                        </TableRadioGroup>

                        <TableRowGroup title="Settings">
                            <TableSwitchRow
                                label="Show Chat Background"
                                subLabel="Shows or hides the theme's background image in chat"
                                icon={<TableRow.Icon source={findAssetId("ImageIcon")} />}
                                value={colorsPref.customBackground !== "hidden"}
                                onValueChange={(value) => {
                                    colorsPref.customBackground = value ? null : "hidden";
                                }}
                            />
                        </TableRowGroup>
                    </View>
                </ActionSheet>;
            }}
        />
    );
}

/** Adds a theme someone shared with a code (copied from the editor's Copy share code). */
async function pasteThemeCode() {
    try {
        const { clipboard } = require("@metro/common");
        const text = String(await clipboard.getString?.() ?? "");
        const theme = themeFromCode(text);
        if (!theme) return showToast("Copy a theme code first (it starts with deltacord-theme:)", findAssetId("XSmallIcon"));
        await saveCustomTheme(theme);
        showToast(`★ ${theme.name} added and on`, findAssetId("StarIcon"));
    } catch (e: any) {
        showToast(`Couldn't add that theme: ${e?.message ?? e}`, findAssetId("XSmallIcon"));
    }
}
