/**
 * How Deltalogger's pages look: Classic (Discord's own look) or Deltarune (black boxes with
 * white borders, yellow headings, "* " lines, like the game's text boxes).
 */
import { getSettings } from "./store";

export type BrowserStyle = "classic" | "deltarune";
export const BROWSER_STYLES: { value: BrowserStyle; label: string; about: string; }[] = [
    { value: "classic", label: "Classic", about: "Discord's own look" },
    { value: "deltarune", label: "Deltarune", about: "Black text boxes with white borders, like the game" },
];

export interface Look {
    dark: boolean;
    /** Page background (undefined keeps Discord's). */
    page?: string;
    card: { borderRadius: number; borderWidth: number; borderColor: string; backgroundColor?: string; };
    text?: string;
    heading?: string;
    accent: string;
    /** Put before each line of a card ("* " in Deltarune). */
    bullet: string;
    upper: boolean;
}

export function lookFor(style: BrowserStyle | undefined): Look {
    if (style === "deltarune") {
        return {
            dark: true,
            page: "#000000",
            card: { borderRadius: 0, borderWidth: 2, borderColor: "#FFFFFF", backgroundColor: "#000000" },
            text: "#FFFFFF",
            heading: "#FFFF00",
            accent: "#FFFF00",
            bullet: "* ",
            upper: true,
        };
    }
    return {
        dark: false,
        card: { borderRadius: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
        accent: "#5865F2",
        bullet: "",
        upper: false,
    };
}

export const currentLook = () => lookFor(getSettings().browserStyle);
