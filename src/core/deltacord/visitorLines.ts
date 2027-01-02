/** What a visitor says, your answers, and when they come next. No Discord imports; tested in tests/visitor.test.ts. */

/** An answer you can give, and the line it leads to. */
export interface Answer { text: string; to: string; }
/** Something she says. With answers, she waits for one; without, it's her last line. */
export interface Line { say: string; answers?: Answer[]; }

const a = (text: string, to: string): Answer => ({ text, to });

/** Every line that follows a greeting. */
export const LINES: Record<string, Line> = {
    // How are you?
    good: { say: "That makes me very happy to hear! What was the best part?", answers: [a("My friends", "friends"), a("Something I made", "made"), a("Just now, really", "now")] },
    soso: { say: "Some days are like that. Would something warm help?", answers: [a("Tea, please", "tea"), a("Pie, please", "pie"), a("I'll be okay", "okay")] },
    bad: { say: "Oh, my child. I am sorry. Would you like some advice, or only a kind word?", answers: [a("Advice", "advice"), a("A kind word", "kind")] },
    advice: { say: "Take one small thing at a time. And tell a friend how you are. You need not carry it alone." },
    kind: { say: "You have made it through every hard day so far. I think that is remarkable." },
    friends: { say: "Good friends are a treasure. Have you told them so?", answers: [a("Of course!", "told"), a("Not yet...", "tell")] },
    told: { say: "Wonderful. I am sure it meant more than they let on." },
    tell: { say: "Then today is a fine day for it. Even a silly message will do." },
    made: { say: "You made something? How splendid! Is it finished?", answers: [a("All done!", "done"), a("Still working on it", "working")] },
    done: { say: "Then you must be proud. I certainly am!" },
    working: { say: "Take your time with it. Good things are baked slowly." },
    now: { say: "Oh! Hee hee. You flatter me, my child." },
    okay: { say: "I believe you. Be gentle with yourself all the same." },

    // Something from the kitchen
    tea: { say: "The kettle is on. Honey, or no honey?", answers: [a("Honey", "honey"), a("No honey", "plain")] },
    honey: { say: "A sweet choice. Mind that you let it cool first!" },
    plain: { say: "Sensible. A good tea needs no help." },
    pie: { say: "Of course! Now, a very important question. Cinnamon, or butterscotch?", answers: [a("Cinnamon", "cinnamon"), a("Butterscotch", "butterscotch"), a("Both!!", "both")] },
    cinnamon: { say: "An excellent choice. The whole house will smell of it." },
    butterscotch: { say: "Ah, someone with taste. A big slice for you, then." },
    both: { say: "Both? ...You are quite right. Why should anyone have to choose?" },
    nopie: { say: "Not hungry? Then I will keep it for later. It is always better the next day." },

    // Water
    drank: { say: "Good! I will not need to scold you, then. Hee hee." },
    notyet: { say: "Then go and get a glass. I will wait right here.", answers: [a("Okay, I'm back!", "back"), a("Later, I promise", "later")] },
    back: { say: "That was quick! Did you truly drink it?", answers: [a("Yes!", "drank"), a("...No", "honest")] },
    honest: { say: "At least you are honest. Off you go, my child!" },
    later: { say: "I shall hold you to that promise." },

    // Jokes
    joke: { say: "What did the skeleton order at the bakery?", answers: [a("What?", "joke2"), a("Spare ribs?", "ribs")] },
    joke2: { say: "Nothing. He had no stomach for it! ...Hee hee hee. Another?", answers: [a("Yes!", "joke3"), a("Please, no", "nojoke")] },
    ribs: { say: "Oh! That is better than my answer. I am going to use that one. Another?", answers: [a("Yes!", "joke3"), a("Please, no", "nojoke")] },
    joke3: { say: "Why are snails such poor storytellers? They always drag it out!" },
    nojoke: { say: "Very well, I will spare you. For today." },

    // Small talk
    you: { say: "How kind of you to ask! I am well. I have been reading about snails.", answers: [a("Tell me more", "snail"), a("...Snails?", "snails")] },
    snail: { say: "Did you know a snail can sleep for months at a time? I am a little jealous." },
    snails: { say: "Do not make that face! They are very interesting creatures." },
    busy: { say: "Then I will not keep you. Good luck, my child!" },
    hello: { say: "Hee hee. It is good to see you. How are you today?", answers: [a("Good!", "good"), a("So-so", "soso"), a("Not great", "bad")] },
    thanks: { say: "You are most welcome. Now go on, and have a lovely time." },

    // Morning and night
    slept: { say: "Splendid! Now, breakfast. What will it be?", answers: [a("Something sweet", "sweet"), a("Nothing yet", "breakfast")] },
    tired: { say: "Then take it slowly today. No one is timing you." },
    sweet: { say: "For breakfast? ...Well. I will not tell if you do not." },
    breakfast: { say: "Even a little something will do. Promise me?", answers: [a("Promise", "later"), a("We'll see", "see")] },
    see: { say: "Hmm. I know that tone, my child." },
    soon: { say: "Good. Sleep well when you do, {name}." },
    minutes: { say: "Five more minutes! I have heard that one before. ...Oh, very well. Five." },
    cant: { say: "That happens to me as well. Put the bright screen down for a while, and breathe slowly." },
};

const FEELING = [a("Good!", "good"), a("So-so", "soso"), a("Not great", "bad")];
const CHAT = [a("Hi! How are you?", "you"), a("Tell me a joke", "joke"), a("A bit busy!", "busy")];

export const GREETINGS: Line[] = [
    { say: "Hello, my child.", answers: CHAT },
    { say: "Hello, {name}. I was just passing by.", answers: CHAT },
    { say: "There you are, my child! How has your day been?", answers: FEELING },
    { say: "I baked something today. Would you like a slice?", answers: [a("Yes please!", "pie"), a("Not right now", "nopie")] },
    { say: "Have you had some water today, {name}?", answers: [a("I have!", "drank"), a("Um... not yet", "notyet")] },
    { say: "I only wanted to see how you were.", answers: FEELING },
    { say: "You are doing well, my child. I am proud of you.", answers: [a("Thank you!", "thanks"), a("Am I really?", "kind")] },
    { say: "Be kind to your friends today. And to yourself, too.", answers: [a("I will!", "thanks"), a("My friends are great", "friends")] },
    { say: "I have heard a new joke. Would you like to hear it?", answers: [a("Yes!", "joke"), a("Please, no", "nojoke")] },
    { say: "Oh! I did not mean to interrupt. Are you busy?", answers: [a("Never for you", "hello"), a("A little", "busy")] },
];
const MORNING: Line[] = [
    { say: "Good morning, my child. Did you sleep well?", answers: [a("Very well!", "slept"), a("Not really", "tired")] },
    { say: "Good morning, {name}. What is for breakfast?", answers: [a("Something sweet", "sweet"), a("Nothing yet", "breakfast")] },
];
const EVENING: Line[] = [{ say: "Good evening, {name}. How was your day?", answers: FEELING }];
const NIGHT: Line[] = [
    { say: "It is getting late, my child. Will you go to bed soon?", answers: [a("Soon!", "soon"), a("Five more minutes", "minutes"), a("I can't sleep", "cant")] },
    { say: "Still awake, {name}? Your bed misses you.", answers: [a("Going now", "soon"), a("Five more minutes", "minutes"), a("I can't sleep", "cant")] },
];
export const ALL_GREETINGS = [...GREETINGS, ...MORNING, ...EVENING, ...NIGHT];

export function pickGreeting(mine: string[], onlyMine: boolean, hour: number, last?: string, random = Math.random): Line {
    // Your own greetings lead into small talk.
    const own: Line[] = mine.map(l => l.trim()).filter(Boolean).map(say => ({ say, answers: CHAT }));
    const timely = hour >= 5 && hour < 11 ? MORNING : hour >= 17 && hour < 22 ? EVENING : hour >= 22 || hour < 5 ? NIGHT : [];
    const all = onlyMine && own.length ? own : [...own, ...GREETINGS, ...timely];
    // Not the same one twice in a row, unless it's the only one.
    const fresh = all.filter(l => l.say !== last);
    const from = fresh.length ? fresh : all;
    return from[Math.min(from.length - 1, Math.floor(random() * from.length))];
}

export const fillGreeting = (line: string, name?: string | null) => line.replace(/\{name\}/gi, () => name || "my child");

/** Around `every` from now, a third earlier or later, so it's never like clockwork. */
export const nextVisit = (now: number, every: number, random: number) => Math.round(now + every * (0.67 + random * 0.66));
