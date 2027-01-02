import DeltacordLogo from "@assets/icons/deltacord.png";
import { Image, PixelRatio } from "react-native";

export { DeltacordLogo };

/** The logo is 32 × 32 pixel art (in a file 12 times that size). */
const ART = 32;

/** The size nearest to `size` at which every pixel of the art is a whole number of screen pixels. */
export function logoSize(size: number) {
    const ratio = PixelRatio.get();
    return Math.max(1, Math.round(size * ratio / ART)) * ART / ratio;
}

/**
 * Deltacord's logo in its own colours. Discord's row icons are recoloured to match the text, which
 * would turn it into a plain white heart, so this is an ordinary picture.
 */
export default function DeltacordIcon({ size = 24 }: { size?: number; }) {
    const side = logoSize(size);
    return <Image source={{ uri: DeltacordLogo }} fadeDuration={0} style={{ width: side, height: side }} />;
}
