// The questions an agent asks the owner (its `question` tool), without a window: which of a turn's
// questions are open, what closes them, folding/unfolding their card above the composer, and what
// their card sends. The store decides all of it (`openQuestions`, `shownQuestions`, `foldQuestions`,
// `answerQuestions`, `cardAbove`); the card only draws it (test/support/page.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MCP_STUB, mockMsg, textOf } from "../../../test/support/harness.ts";
import { openPage, type Page } from "../support/page.ts";

type Step = Record<string, unknown>;
/** A `question` call of the agent's, with a few options. */
const asks = (question: string, labels = ["yes", "no"], extra: Record<string, unknown> = {}) => ({ name: "question", args: { question, options: labels.map((label) => ({ label })), ...extra } });
/** Whether the model was given a message of the owner's that says `text`: the start of a turn of its own. */
const heard = (p: Page, text: string) =>
	p.h.mock.state.requests.some((q: any) => {
		const last = q.body.messages.at(-1);
		return last?.role === "user" && textOf(last.content).includes(text);
	});
/** The work has answered that message of the owner's (the scripted model echoes what it is given), and is over. */
const echoed = (p: Page, text: string) => p.until(() => p.answers().some((a) => a.includes(text)) && !p.tab().busy, `the agent's answer to ${JSON.stringify(text)}`);
/** The agent was given that message of the owner's and has answered it, and the turn is over. */
const answered = (p: Page, text: string) => p.until(() => heard(p, text), `the agent to be given ${JSON.stringify(text)}`).then(() => echoed(p, text));
/** What the open questions of the tab in front ask, in order; none when nothing is open. */
const open = (p: Page) => (p.store.openQuestions(p.tab())?.asked ?? []).map((q) => q.question);
/** How many tabs wait for the owner, as the app's icon was last told. */
const waiting = (p: Page) => p.outside.findLast((o) => o.what === "badge")?.args[0];
/** The owner's messages in the tab in front, as typed. */
const owner = (p: Page) => p.tab().items.flatMap((i) => (i.t === "user" ? [i.text] : []));
/** A turn that asks and ends: the questions are open, and the agent is done. */
async function asked(p: Page, steps: Step[], said: string, questions: string[]): Promise<void> {
	const before = p.answers().length;
	await p.store.submit(p.tab(), mockMsg(steps, `${said} `));
	await p.until(() => p.answers().length > before && !p.tab().busy, `the turn that asks (${said})`);
	assert.deepEqual(open(p), questions);
}

test("the questions of a turn are one item in the order asked, and their card sends one message of the owner's that closes them", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await asked(p, [{ tools: [asks("Which side?"), asks("Which end?", ["top", "bottom"]), { name: "question", args: { question: "Anything else?" } }] }, { text: "asked three" }], "ask three", ["Which side?", "Which end?", "Anything else?"]);
	// One item for the turn's questions, each as the agent asked it: its options in order, none where it is answered by typing.
	const turn = tab.items.filter((i) => i.t === "questions");
	assert.equal(turn.length, 1);
	assert.deepEqual(turn[0].asked.map((q) => (q.options ?? []).map((o) => o.label)), [["yes", "no"], ["top", "bottom"], []]);
	// Their card stands above the composer, and the tab waits for the owner.
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.equal(p.store.shownQuestions(tab)?.task, turn[0].task);
	assert.ok(p.store.waits(tab));
	// Folding the card hides it above the composer while keeping the questions open and waiting, then unfolding brings it back.
	p.store.foldQuestions(tab, true);
	assert.equal(p.store.cardAbove(tab), undefined);
	assert.equal(p.store.shownQuestions(tab), undefined);
	assert.deepEqual(open(p), ["Which side?", "Which end?", "Anything else?"]);
	assert.ok(p.store.waits(tab));
	p.store.foldQuestions(tab, false);
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.equal(p.store.shownQuestions(tab)?.task, turn[0].task);
	// What the card sends (a line per question answered, the skipped one left out) goes as one message, and
	// nothing of the composer's goes with it.
	tab.draft = "half a thought";
	const answer = "Q1: yes\nQ2: bottom";
	const sent = owner(p).length;
	await p.store.answerQuestions(tab, answer);
	await answered(p, answer);
	assert.deepEqual(owner(p).slice(sent), [answer]);
	assert.equal(tab.draft, "half a thought");
	// Answered: nothing is open, no card, and the owner's message follows the questions in the thread.
	assert.deepEqual(open(p), []);
	assert.equal(p.store.cardAbove(tab), undefined);
	assert.ok(!p.store.waits(tab));
	const order = tab.items.filter((i) => i.t === "questions" || i.t === "user").map((i) => i.t);
	assert.deepEqual(order.slice(-2), ["questions", "user"]);
});

test("a question where several answers may be ticked says so, and its ticks go as one message", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await asked(p, [{ tools: [asks("Which colors?", ["green", "blue", "red"], { multiSelect: true })] }, { text: "colors asked" }], "ask colors", ["Which colors?"]);
	assert.equal(p.store.openQuestions(tab)!.asked[0].multiSelect, true);
	await p.store.answerQuestions(tab, "green, red");
	await answered(p, "green, red");
	assert.deepEqual(open(p), []);
	assert.equal(owner(p).at(-1), "green, red");
});

test("open questions go with a typed message, at once, and the tab no longer waits", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await asked(p, [{ tools: [asks("Which bin?", ["blue", "green"])] }, { text: "bin asked" }], "ask a bin", ["Which bin?"]);
	assert.ok(p.store.waits(tab));
	assert.equal(waiting(p), 1, "the app's icon counts the tab");
	// A message of the owner's answers them the moment it is sent, before the agent has it.
	const sending = p.store.submit(tab, "never mind the bins");
	assert.deepEqual(open(p), []);
	assert.ok(!p.store.waits(tab));
	assert.equal(waiting(p), 0);
	await sending;
	await answered(p, "never mind the bins");
	assert.deepEqual(open(p), []);
	assert.equal(p.store.cardAbove(tab), undefined);
});

test("open questions go when the agent's next turn begins without a word of the owner's here", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await asked(p, [{ tools: [asks("Which lid?", ["round", "square"])] }, { text: "lid asked" }], "ask a lid", ["Which lid?"]);
	// A message from another UI starts the agent's next turn.
	await p.call("POST", "/agents/main/prompt", { prompt: "a word from elsewhere", session: "main", wait: false });
	await p.until(() => open(p).length === 0, "the questions to close with the next turn");
	await answered(p, "a word from elsewhere");
	assert.equal(p.store.cardAbove(tab), undefined);
	assert.ok(owner(p).includes("a word from elsewhere"), "what was said elsewhere is in the conversation");
});

test("open questions come back when the page is loaded anew, from the turn's record", async (t) => {
	let p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	await asked(p, [{ tools: [asks("Which bin?", ["blue", "green"])] }, { text: "bin asked" }], "ask a bin", ["Which bin?"]);
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read again");
	assert.deepEqual(open(p), ["Which bin?"]);
	assert.deepEqual(p.store.openQuestions(p.tab())!.asked[0].options?.map((o) => o.label), ["blue", "green"]);
	assert.equal(p.store.cardAbove(p.tab()), "questions");
	assert.equal(p.store.shownQuestions(p.tab())?.asked[0].question, "Which bin?");
	// Answered here, they stay closed after another load.
	await p.store.submit(p.tab(), "the green one");
	await answered(p, "the green one");
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read once more");
	assert.deepEqual(open(p), []);
});

test("a message steered into the work before the agent asks leaves the questions open, also after a load", async (t) => {
	let p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	// The owner writes while the work is at the model, and the agent asks after that.
	let go = false;
	p.h.mock.state.scripts.road = [{ tools: [asks("Which road?", ["north", "south"])], until: () => go }, { text: "road asked" }];
	const asked = p.h.mock.state.requests.length;
	await p.store.submit(tab, "@@REF:road@@ take me home ");
	// At the model, not only begun: a message that comes before the work has reached the model waits for its end instead.
	await p.until(() => tab.busy && p.h.mock.state.requests.length > asked, "the turn to be at work, with the model");
	await p.store.submit(tab, "the quick way please");
	const steered = tab.items.findLast((i) => i.t === "user")!;
	assert.ok(steered.steer, "the message went into the running work");
	go = true;
	await p.until(() => open(p).length === 1, "the question asked after the message");
	// The work answers the steered message after it asked, and ends.
	await echoed(p, "the quick way please");
	assert.deepEqual(open(p), ["Which road?"]);
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.equal(p.store.shownQuestions(tab)?.asked[0].question, "Which road?");
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read again");
	assert.deepEqual(open(p), ["Which road?"]);
	// A message of its own answers it.
	await p.store.submit(p.tab(), "north it is");
	await answered(p, "north it is");
	assert.deepEqual(open(p), []);
});

test("a message steered into the work after the agent asked closes the questions, also after a load", async (t) => {
	let p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	// The agent asks, and the owner writes while the turn still works.
	let end = false;
	p.h.mock.state.scripts.lane = [{ tools: [asks("Which lane?", ["left", "right"])] }, { text: "lane asked", until: () => end }];
	await p.store.submit(tab, "@@REF:lane@@ and the lane ");
	await p.until(() => open(p).length === 1 && tab.busy, "the question, with the turn still at work");
	await p.store.submit(tab, "the left one");
	assert.ok(tab.items.findLast((i) => i.t === "user")!.steer, "the message went into the running work");
	await p.until(() => open(p).length === 0, "the steered message to answer the question");
	end = true;
	await echoed(p, "the left one");
	assert.deepEqual(open(p), []);
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read again");
	assert.deepEqual(open(p), [], "a message that came after the question answered it");
	assert.equal(p.store.cardAbove(p.tab()), undefined);
});

test("a question asked after a message was steered into the turn is open alone, at its place in the turn", async (t) => {
	let p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	let go = false;
	p.h.mock.state.scripts.paint = [{ tools: [asks("Which colour?", ["red", "blue"])] }, { tools: [asks("Which size?", ["small", "large"])], until: () => go }, { text: "paint asked" }];
	await p.store.submit(tab, "@@REF:paint@@ paint the shed ");
	await p.until(() => open(p).length === 1 && tab.busy, "the first question, with the turn still at work");
	assert.deepEqual(open(p), ["Which colour?"]);
	// The owner writes into the running turn, which then asks again.
	await p.store.submit(tab, "any colour will do");
	await p.until(() => open(p).length === 0, "the steered message to answer the first question");
	go = true;
	/** The second question alone is open; the turn's record holds both, and the open one is its second. */
	const alone = (p: Page) => {
		assert.deepEqual(open(p), ["Which size?"]);
		const turn = p.tab().items.findLast((i) => i.t === "questions")!;
		assert.deepEqual(turn.asked.filter(Boolean).map((q) => q.question), ["Which colour?", "Which size?"]);
		assert.equal(turn.asked.indexOf(p.store.openQuestions(p.tab())!.asked[0]), 1);
	};
	await p.until(() => open(p).length === 1, "the question asked after the message");
	alone(p);
	await echoed(p, "any colour will do");
	alone(p);
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read again");
	alone(p);
	await p.store.submit(p.tab(), "large");
	await answered(p, "large");
	assert.deepEqual(open(p), []);
});

test("with the questions' card turned off, questions are open without a card; turned on again, the card is back", async (t) => {
	const p = await openPage({ agents: { main: {} }, prefs: { questionCards: false } });
	t.after(() => p.close());
	const tab = p.tab();
	await asked(p, [{ tools: [asks("Which mug?", ["red", "white"])] }, { text: "mug asked" }], "ask a mug", ["Which mug?"]);
	assert.equal(p.store.questionCards, false);
	assert.equal(p.store.shownQuestions(tab), undefined);
	assert.equal(p.store.cardAbove(tab), undefined);
	// Still open: the tab waits for the owner.
	assert.ok(p.store.waits(tab));
	// The switch in Settings > General: the preference goes to the app, and the store has what the app kept.
	p.store.prefs = await (globalThis as any).window.pine.prefs({ questionCards: true });
	p.store.touch();
	assert.equal(p.prefs().questionCards, true);
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.deepEqual((p.store.shownQuestions(tab)?.asked ?? []).map((q) => q.question), ["Which mug?"]);
	// A typed message answers it either way.
	await p.store.submit(tab, "the white one");
	await answered(p, "the white one");
	assert.deepEqual(open(p), []);
});

test("the page knows that a conversation with open questions has read outside content, and only then", async (t) => {
	const feed = { command: process.execPath, args: [MCP_STUB], env: { MCP_LABEL: "feed" }, taints: true };
	const p = await openPage({ agents: { main: { agent: { mcp: { feed } } } } });
	t.after(() => p.close());
	const tab = p.tab();
	const key = `${tab.agent}:${tab.session}`;
	await asked(p, [{ tools: [asks("Which tray?")] }, { text: "tray asked" }], "ask a tray", ["Which tray?"]);
	await p.store.refreshTaints();
	assert.ok(!p.store.taints.has(key), "not without the mark");
	// A turn that reads outside content (a server whose answers are other people's words), then asks again.
	await asked(p, [{ tools: [{ name: "mcp__feed__echo", args: { text: "from outside" } }] }, { tools: [asks("Which shelf?")] }, { text: "shelf asked" }], "ask a shelf", ["Which shelf?"]);
	// The page asks the daemon again when a turn ends: the card is told by this mark.
	await p.until(() => p.store.taints.has(key), "the conversation's mark to reach the page");
	assert.deepEqual(open(p), ["Which shelf?"]);
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.equal(p.store.shownQuestions(tab)?.asked[0].question, "Which shelf?");
});
