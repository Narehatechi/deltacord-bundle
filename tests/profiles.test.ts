import assert from "node:assert/strict";
import { test } from "node:test";

import { parseProfiles, toPc } from "../src/core/deltacord/profiles/exchange.ts";
import { differing, partsIn, pickParts, planRequests, type ProfileData, type SavedProfile } from "../src/core/deltacord/profiles/plan.ts";

const base = { id: "a", kind: "main", label: "Me", userId: "1", savedAt: 5, hasAvatarImage: true } as const;
/** The way profiles were saved before banners and the rest. */
const old: SavedProfile = { ...base, name: "Sam", avatarHash: "h1", pronouns: "", bio: "hi", themeColors: null, accentColor: null };
const full: SavedProfile = {
    ...old, bannerHash: "b1", hasBannerImage: true, themeColors: [1, 2], avatarDecoration: { asset: "x", skuId: "10" },
    nameplate: { skuId: "20", asset: "np/", label: "L", palette: "violet" }, nameStyle: { fontId: 3, effectId: 4, colors: [5] },
    collectibles: [{ skuId: "30", type: 1 }, { skuId: "40", type: 3 }], primaryGuildId: "77",
    customStatus: { text: "yo", emojiId: "0", emojiName: "", expiresAtMs: "0" }, presence: "idle",
};
const now: ProfileData = {
    name: "Other", avatarHash: "z", bannerHash: "y", pronouns: "p", bio: "", themeColors: null, accentColor: 9,
    avatarDecoration: { asset: "q", skuId: "11" }, nameplate: null, nameStyle: null, collectibles: [], primaryGuildId: null, customStatus: null, presence: "online",
};

test("profiles saved by older versions never touch what they didn't save", () => {
    assert.deepEqual(partsIn(old, "main"), ["name", "avatar", "bio", "pronouns", "colors"]);
    assert.deepEqual(differing(old, now), ["name", "avatar", "bio", "pronouns", "colors"]);
});

test("nothing is sent when you're already wearing it", () => {
    const { id, kind, label, userId, savedAt, hasAvatarImage, hasBannerImage, ...data } = full;
    assert.deepEqual(differing(full, data), []);
    assert.deepEqual(differing(full, { ...data, collectibles: [...data.collectibles!].reverse() }), []);
});

test("a picture Discord gave a new id isn't uploaded again", () => {
    const worn = { ...full, avatarHashes: ["h1", "h2"], bannerHashes: ["b2"] };
    assert.deepEqual(differing(worn, { ...worn, avatarHash: "h2", bannerHash: "b2" }), []);
    assert.deepEqual(differing(worn, { ...worn, avatarHash: "h3" }), ["avatar"]);
    assert.deepEqual(differing({ ...worn, avatarHash: null }, { ...worn, avatarHash: "h2" }), ["avatar"]);
});

test("requests use Discord's own field names", () => {
    const plan = planRequests(full, differing(full, now), { avatar: "data:a", banner: "data:b" });
    assert.deepEqual(Object.assign({}, ...plan.identity.map(c => c.body)), {
        global_name: "Sam", avatar: "data:a", avatar_decoration_sku_id: "10", nameplate_sku_id: "20",
        display_name_font_id: 3, display_name_effect_id: 4, display_name_colors: [5],
    });
    assert.deepEqual(Object.assign({}, ...plan.profile.map(c => c.body)), {
        bio: "hi", pronouns: "", theme_colors: [1, 2], accent_color: null, banner: "data:b", collectibles_sku_ids: ["30", "40"],
    });
    const server = planRequests({ ...full, kind: "server", nameplate: null }, ["name", "nameplate", "colors", "avatar"], {});
    assert.deepEqual(server.identity.map(c => c.body), [{ nick: "Sam" }, { collectibles: { nameplate: null } }]);
    assert.deepEqual(server.profile.map(c => c.body), [{ theme_colors: [1, 2] }]);
});

test("you can load only some parts, and the safety copy holds just those", () => {
    assert.deepEqual(differing(full, now, ["bio", "tag"]), ["bio", "tag"]);
    assert.deepEqual(pickParts(now, ["bio", "colors"]), { bio: "", themeColors: null, accentColor: 9 });
});

test("a profile survives the trip through a file", () => {
    const pictures = { avatar: "data:image/png;base64,AAAA", banner: "data:image/gif;base64,BBBB" };
    const file = JSON.stringify({ format: "deltacord-profiles", version: 1, exportedAt: 1, profiles: [toPc(full, pictures)] });
    const [{ profile, pictures: back }] = parseProfiles(file, () => "new");
    assert.deepEqual(back, pictures);
    assert.deepEqual(JSON.parse(JSON.stringify({ ...profile, avatarHash: "h1", bannerHash: "b1", id: "a" })), JSON.parse(JSON.stringify(full)));
    assert.deepEqual(partsIn(parseProfiles(JSON.stringify({ format: "deltacord-profiles", version: 1, profiles: [toPc({ ...old, hasAvatarImage: false }, {})] }), () => "n")[0].profile, "main"),
        ["name", "bio", "pronouns", "colors"]);
});

test("a PC profile comes in with its effect and name style", () => {
    const [{ profile, pictures }] = parseProfiles(JSON.stringify({
        format: "deltacord-profiles", version: 1, profiles: [{
            id: "x", label: "PC", kind: "main", userId: "1", savedAt: 3, data: {
                globalName: null, bio: null, avatarDataUrl: "https://cdn.discordapp.com/avatars/1/a.png", bannerDataUrl: null,
                profileEffect: { skuId: "30", title: "t", effects: [] }, displayNameStyles: { font_id: 1, effect_id: 2, colors: [3] }, status: "dnd",
            }
        }]
    }), () => "n");
    assert.equal(pictures.avatar, "https://cdn.discordapp.com/avatars/1/a.png");
    assert.deepEqual([profile.bio, profile.bannerHash, profile.presence, profile.collectibles, profile.nameStyle],
        ["", null, "dnd", [{ skuId: "30", type: 1 }], { fontId: 1, effectId: 2, colors: [3] }]);
    assert.equal(profile.themeColors, undefined);
});

test("odd files are refused, and odd contents left out", () => {
    for (const bad of ["", "{}", '{"format":"deltacord-profiles","version":1,"profiles":[]}', '{"format":"deltacord-profiles","version":2,"profiles":[1]}']) {
        assert.throws(() => parseProfiles(bad, () => "n"));
    }
    const [{ profile, pictures }] = parseProfiles(JSON.stringify({
        format: "deltacord-profiles", version: 1, profiles: [{
            label: "x", kind: "main", userId: "../..", data: { avatarDataUrl: "https://evil.example/a.png", primaryGuildId: "abc", avatarDecoration: { skuId: 5 }, status: "gone", accentColor: 1e9 }
        }]
    }), () => "n");
    assert.deepEqual([profile.userId, pictures.avatar, profile.avatarHash, profile.primaryGuildId, profile.avatarDecoration, profile.presence, profile.accentColor],
        ["", undefined, undefined, undefined, undefined, undefined, undefined]);
});
