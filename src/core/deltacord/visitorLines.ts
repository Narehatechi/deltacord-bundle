/** What a visitor says, and when they come next. No Discord imports; tested in tests/visitor.test.ts. */

export const GREETINGS = [
    "Hello, my child.",
    "Hello, {name}. I was just passing by.",
    "There you are, my child! I hope your day is a gentle one.",
    "I baked something today. I will save you a slice.",
    "Have you had some water today, {name}?",
    "Do not mind me. I only wanted to see how you were.",
    "You are doing well, my child. I am proud of you.",
    "Be kind to your friends today. And to yourself, too.",
    "Please remember to rest your eyes now and then.",
    "Oh! I did not mean to interrupt. Carry on, my child.",
];
const MORNING = ["Good morning, my child. Did you sleep well?", "Good morning, {name}. Do not skip breakfast!"];
const EVENING = ["Good evening, {name}. How was your day?"];
const NIGHT = ["It is getting late, my child. Do not stay up too long.", "Still awake, {name}? Your bed misses you."];

export function pickGreeting(mine: string[], onlyMine: boolean, hour: number, last?: string, random = Math.random): string {
    const own = mine.map(l => l.trim()).filter(Boolean);
    const timely = hour >= 5 && hour < 11 ? MORNING : hour >= 17 && hour < 22 ? EVENING : hour >= 22 || hour < 5 ? NIGHT : [];
    const all = onlyMine && own.length ? own : [...own, ...GREETINGS, ...timely];
    // Not the same one twice in a row, unless it's the only one.
    const fresh = all.filter(l => l !== last);
    const from = fresh.length ? fresh : all;
    return from[Math.min(from.length - 1, Math.floor(random() * from.length))];
}

export const fillGreeting = (line: string, name?: string | null) => line.replace(/\{name\}/gi, () => name || "my child");

/** Around `every` from now, a third earlier or later, so it's never like clockwork. */
export const nextVisit = (now: number, every: number, random: number) => Math.round(now + every * (0.67 + random * 0.66));
