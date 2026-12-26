import assert from "node:assert/strict";
import { test } from "node:test";

import { ALL_GREETINGS, fillGreeting, GREETINGS, type Line, LINES, nextVisit, pickGreeting } from "../src/core/deltacord/visitorLines.ts";

test("greetings never repeat back to back, and fit the time of day", () => {
    for (let i = 0; i < 1; i += 0.01) assert.notEqual(pickGreeting([], false, 14, GREETINGS[0].say, () => i).say, GREETINGS[0].say);
    assert.match(pickGreeting([], false, 8, undefined, () => 0.999).say, /morning/);
    assert.match(pickGreeting([], false, 2, undefined, () => 0.999).say, /awake/);
});

test("your own greetings can be the only ones", () => {
    assert.equal(pickGreeting([" hi ", ""], true, 14, "hi", () => 0.9).say, "hi");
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

test("every answer leads somewhere, every talk ends, and nothing is left unused", () => {
    const used = new Set<string>();
    const depth = (line: Line, path: string[]): number => {
        assert.ok(line.say.length <= 120, line.say);
        if (!line.answers) return 0;
        assert.ok(line.answers.length >= 2 && line.answers.length <= 3, line.say);
        return 1 + Math.max(...line.answers.map(({ text, to }) => {
            assert.ok(text.length <= 24, text);
            assert.ok(LINES[to], `"${text}" leads to missing "${to}"`);
            assert.ok(!path.includes(to), `${[...path, to].join(" > ")} goes in circles`);
            used.add(to);
            return depth(LINES[to], [...path, to]);
        }));
    };
    for (const greeting of ALL_GREETINGS) assert.ok(depth(greeting, []) <= 6, greeting.say);
    assert.deepEqual(Object.keys(LINES).filter(k => !used.has(k)), []);
});
