import assert from "node:assert/strict";
import { test } from "node:test";

import { fillGreeting, GREETINGS, nextVisit, pickGreeting } from "../src/core/deltacord/visitorLines.ts";

test("greetings never repeat back to back, and fit the time of day", () => {
    for (let i = 0; i < 1; i += 0.01) assert.notEqual(pickGreeting([], false, 14, GREETINGS[0], () => i), GREETINGS[0]);
    assert.match(pickGreeting([], false, 8, undefined, () => 0.999), /morning/);
    assert.match(pickGreeting([], false, 2, undefined, () => 0.999), /awake/);
});

test("your own greetings can be the only ones", () => {
    assert.equal(pickGreeting([" hi ", ""], true, 14, "hi", () => 0.9), "hi");
    assert.ok(GREETINGS.includes(pickGreeting([], true, 14, undefined, () => 0)));
});

test("names are filled in, even odd ones", () => {
    assert.equal(fillGreeting("Hello, {name}. {name}!", "$& Sam"), "Hello, $& Sam. $& Sam!");
    assert.equal(fillGreeting("Hello, {name}."), "Hello, my child.");
});

test("the next visit is around the chosen time", () => {
    assert.equal(nextVisit(1000, 100, 0), 1067);
    assert.equal(nextVisit(1000, 100, 1), 1133);
});
