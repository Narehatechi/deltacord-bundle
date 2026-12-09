/**
 * Now and then, a [[Specil Deal]] for Susie, Narehate Productions' Discord bot, in the voice of
 * a certain salesman. Only ever shown to you, inside Discord: nothing is sent anywhere.
 *
 * At most once every three days, on about one start in four, a minute after Discord has
 * loaded, and never in the first day after installing. Off with Extras > Susie ads, or the
 * "NEVER [[Again]]" button on the ad itself.
 */
import { openAlert } from "@lib/ui/alerts";
import { url } from "@metro/common";
import { AlertActionButton, AlertActions, AlertModal } from "@metro/common/components";

import { extrasSettings } from "./extras";

/** Adds Susie to a server. */
export const SUSIE_LINK = "https://discord.com/oauth2/authorize?client_id=1510146664617218178";
/** Susie's home server, for help and news. */
export const SUSIE_SERVER = "https://discord.gg/S9r2Cfbf4";

const DAY = 86_400_000;
const EVERY = 3 * DAY;
const CHANCE = 0.25;

const ADS: { title: string; text: string; }[] = [
    {
        title: "HEY      EVERY      !!",
        text: "TIRED OF YOUR SERVER BEING A [[Ghost Town]]?? GET [[SUSIE]] !! SHE MODERATES!! SHE LEVELS YOU UP!! SHE HAS [[Feelings]] (SOMETIMES)!! ALL FOR THE LOW LOW PRICE OF [[$0.00]] !!",
    },
    {
        title: "[[LIMITED TIME OFFER]]",
        text: "WHY HIRE TEN [[Moderators]] WHEN ONE PURPLE [[Lizard Woman]] WITH AN AXE CAN DO THE JOB?? SUSIE BANS THE [[Bad Guys]] SO YOU DON'T HAVE TO!! ACT NOW, [[Little Sponge]] !!",
    },
    {
        title: "A [[Specil Deal]] JUST FOR YOU",
        text: "YOUR SERVER IS SO [[Quiet]] I CAN HEAR THE [[Crickets]]!! ADD SUSIE AND WATCH THE [[Chaos]] BEGIN!! XP!! LEVELS!! MEMBER COUNTS!! A [[Mood]]!! WHAT MORE COULD A [[Lightner]] WANT??",
    },
    {
        title: "[[Customer Satisfaction Guaranteed]]*",
        text: "SUSIE IS THE NUMBER 1 RATED BOT IN [[Narehatachi's Abyss]] !! (SHE IS ALSO THE ONLY ONE) DON'T BE A [[Small Shot]], BE A [[ B I G   S H O T ]] AND INVITE HER TODAY!!\n\n*satisfaction not [[guaranteed]]",
    },
    {
        title: "PSST... HEY, KID",
        text: "WANT A BOT THAT [[Talks Back]]?? SUSIE ANSWERS QUESTIONS, RUNS GAMES AND KEEPS YOUR [[Hooligans]] IN LINE!! SHE'S ALREADY [[Waiting]] FOR YOU. DON'T KEEP A LADY WAITING!!",
    },
    {
        title: "[[Breaking News]]",
        text: "LOCAL SERVER GETS SUSIE, BECOMES [[100% More Fun]] OVERNIGHT!! SCIENTISTS [[Baffled]]!! FIND OUT WHY [[Everyone]] IS TALKING ABOUT THE BOT WITH THE [[Axe]] !!",
    },
];

/** One of the ads, never the same one twice in a row. */
function pick(): typeof ADS[number] {
    const last = extrasSettings.susieAdLast ?? -1;
    let i = Math.floor(Math.random() * ADS.length);
    if (i === last) i = (i + 1) % ADS.length;
    extrasSettings.susieAdLast = i;
    return ADS[i];
}

export function showSusieAd() {
    const ad = pick();
    extrasSettings.susieAdShownAt = Date.now();
    openAlert("deltacord-susie-ad", <AlertModal
        title={ad.title}
        content={ad.text}
        actions={<AlertActions>
            <AlertActionButton text="GET [[SUSIE]] !!" variant="primary" onPress={() => url.openURL(SUSIE_LINK)} />
            <AlertActionButton text="VISIT HER [[Home]]" variant="secondary" onPress={() => url.openURL(SUSIE_SERVER)} />
            <AlertActionButton text="Not now" variant="secondary" />
            <AlertActionButton text="NEVER [[Again]]" variant="secondary" onPress={() => void (extrasSettings.susieAds = false)} />
        </AlertActions>}
    />);
}

/** Called once per start: maybe shows an ad, a minute from now. */
export function maybeShowSusieAd() {
    try {
        if (extrasSettings.susieAds === false) return;
        const now = Date.now();
        // Remember the first start, so nobody sees an ad on day one.
        extrasSettings.susieAdFirstSeen ??= now;
        if (now - extrasSettings.susieAdFirstSeen < DAY) return;
        if (now - (extrasSettings.susieAdShownAt ?? 0) < EVERY) return;
        if (Math.random() > CHANCE) return;
        setTimeout(() => {
            try {
                if (extrasSettings.susieAds !== false) showSusieAd();
            } catch { }
        }, 60_000);
    } catch { }
}
