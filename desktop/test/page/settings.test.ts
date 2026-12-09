// What the page holds of pine's settings, without a window: the agents it lists and how that list
// follows what is made and changed, the settings tab, a setting the daemon refuses, the model
// agents run on and what happens when none answers, an agent's color, and the browser of the web
// tools (test/support/page.ts). What the daemon does with each change is tested where the daemon
// is (test/owner.test.ts at the root); here it is what the store does with the answer.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { browserPlaces } from "../../../src/browser-build.ts";
import { AGENT_COLORS } from "../../src/theme.ts";
import { openPage, type Page } from "../support/page.ts";

/** A JSON file of the test's home as it is now. */
const read = (p: Page, ...file: string[]) => JSON.parse(fs.readFileSync(path.join(p.h.home, ...file), "utf8"));
/** The toasts that say something went wrong. */
const errors = (p: Page) => p.toasts.filter((t) => t.type === "error");

test("the page lists pine's agents, the main one first, each with what it is for, what it runs on and whom it hands work to", async (t) => {
	const p = await openPage({
		agents: {
			alpha: { files: { "AGENTS.md": "Looks things up on the web.\n\nYou are alpha.\n" } },
			main: { agent: { delegates: ["alpha"] }, files: { "AGENTS.md": "The main agent: it administers pine.\n\nYou are the main agent.\n" } },
		},
	});
	t.after(() => p.close());
	assert.deepEqual(p.store.agents.map((a) => [a.id, a.main]), [["main", true], ["alpha", false]]);
	// What an agent is for is the first paragraph of its instructions.
	assert.deepEqual(p.store.agents.map((a) => a.description), ["The main agent: it administers pine.", "Looks things up on the web."]);
	const main = p.store.agent("main")!;
	assert.deepEqual([main.model, main.delegates], ["mock/m", ["alpha"]]);
	// The conversation in front is the main agent's own.
	assert.deepEqual([p.tab().agent, p.tab().session], ["main", "main"]);
});

test("the topics an agent's own routes can react to are read with the agent and changed like its other settings, and a topic of pine's own is refused", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: { agent: { listen: ["house/#"] } } } });
	t.after(() => p.close());
	assert.deepEqual((await p.api.agentDetail("scout")).listen, ["house/#"]);
	assert.deepEqual((await p.api.agentDetail("main")).listen, []);
	// What the page saves: the whole new list.
	await p.api.updateAgent("scout", { listen: ["house/#", "hook/door"] });
	assert.deepEqual((await p.api.agentDetail("scout")).listen, ["house/#", "hook/door"]);
	assert.deepEqual(read(p, "agents", "scout", "agent.json").listen, ["house/#", "hook/door"]);
	// What an agent hears of pine's own topics is fixed, and no list opens more of it.
	await assert.rejects(p.api.updateAgent("scout", { listen: ["agent/main/done"] }), /topic of pine's own/);
	assert.deepEqual((await p.api.agentDetail("scout")).listen, ["house/#", "hook/door"]);
	// An empty list takes them all away, and the file is as if there had never been one.
	await p.api.updateAgent("scout", { listen: [] });
	assert.equal("listen" in read(p, "agents", "scout", "agent.json"), false);
});

test("a route saved again from its form keeps whenBusy and reply, also one that answers through a source of its agent's that is gone", async (t) => {
	const p = await openPage({
		agents: { main: {}, scout: {} },
		pine: {
			routes: [
				{ name: "dispatch", on: "ws/dispatch", agent: "scout", whenBusy: "queue", reply: { topic: "out/chat", payload: { chat: 7 } } },
				{ name: "mine", of: "scout", on: "state/agent/scout/k", agent: "scout", reply: { topic: "out/source/gone@scout" } },
			],
		},
	});
	t.after(() => p.close());
	const { routeKept } = await p.load<typeof import("../../src/things.ts")>("things.ts");
	// What the form sends: its own fields, what it keeps of the route, and the route it replaces.
	const save = async (name: string, fields: Record<string, string>) => {
		const was = (await p.api.routes()).find((r) => r.name === name)!;
		return p.store.attempt(() => p.api.addRoute({ name, on: was.on.join(", "), ...fields, ...routeKept(was, Boolean(fields.agent)), replace: name }));
	};
	const route = (name: string) => read(p, "pine.json").routes.find((r: { name: string }) => r.name === name);
	assert.ok(await save("dispatch", { agent: "scout", prompt: "new words" }));
	assert.ok(await save("mine", { agent: "scout", prompt: "new words" }));
	assert.equal(errors(p).length, 0);
	assert.deepEqual([route("dispatch").prompt, route("dispatch").whenBusy, route("dispatch").reply], ["new words", "queue", { topic: "out/chat", payload: { chat: 7 } }]);
	assert.deepEqual([route("mine").prompt, route("mine").of, route("mine").reply], ["new words", "scout", { topic: "out/source/gone@scout" }]);
	// A route that no longer wakes an agent leaves them behind instead of being refused.
	assert.ok(await save("dispatch", { set: '{"agent/main/seen": "yes"}' }));
	assert.deepEqual([route("dispatch").agent, route("dispatch").whenBusy, route("dispatch").reply], [undefined, undefined, undefined]);
});

test("an agent that was made is in the page's list once it is asked again, and its conversation opens in a tab", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: {} } });
	t.after(() => p.close());
	const made = await p.api.createAgent({ id: "books", instructions: "You are books. You keep the books.\n\nYou answer in one line." });
	assert.equal(made.id, "books");
	// Asked again, as when the window comes to the front or a turn has ended.
	await p.store.refreshAgents();
	assert.deepEqual(p.store.agents.map((a) => a.id), ["main", "scout", "books"]);
	assert.equal(p.store.agent("books")!.description, "You are books. You keep the books.");
	// What it is for is kept nowhere but in its instructions.
	assert.equal("description" in read(p, "agents", "books", "agent.json"), false);
	await p.until(() => p.store.conversations.has("books"), "the new agent's conversations to be asked for");
	// Its own conversation opens in front.
	await p.store.openTab("books", "main");
	assert.deepEqual([p.tab().kind, p.tab().agent, p.tab().session], ["chat", "books", "main"]);
	assert.equal(p.store.tabs.filter((x) => x.kind === "chat").length, 2, "the conversation that was open stays open");
});

test("the settings are a tab beside the conversations, opened at the page and the agent asked for, and put away by the command that opened them", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: {} } });
	t.after(() => p.close());
	const chat = p.tab();
	await p.store.command("settings");
	const settings = p.tab();
	assert.equal(settings.kind, "settings");
	assert.equal(p.store.section, "general");
	assert.ok(p.store.tabs.includes(chat), "the conversation stays open behind it");
	// Another page of them, and an agent's own: the same tab.
	await p.store.command("settings:events");
	assert.deepEqual([p.tab(), p.store.section, p.store.settingsAgent], [settings, "events", undefined]);
	p.store.openSettings("agents", "scout");
	assert.deepEqual([p.tab(), p.store.section, p.store.settingsAgent], [settings, "agents", "scout"]);
	assert.equal(p.store.tabs.filter((x) => x.kind === "settings").length, 1);
	await p.store.command("settings");
	assert.equal(p.store.tabs.some((x) => x.kind === "settings"), false);
	assert.equal(p.tab(), chat);
});

test("a setting changed from the page is pine's at once, and one the daemon refuses is said as an error and changes nothing", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const now = async () => (await p.api.settings()).find((x) => x.key === "limits.maxDownloadMb")!.now;
	assert.ok(await p.store.attempt(() => p.api.setSetting("limits.maxDownloadMb", 123)));
	assert.equal(read(p, "pine.json").limits.maxDownloadMb, 123);
	assert.equal(await now(), "123");
	assert.equal(errors(p).length, 0);
	assert.equal(await p.store.attempt(() => p.api.setSetting("limits.maxDownloadMb", 0)), undefined);
	assert.equal(errors(p).length, 1, "the refusal is said where the owner is");
	assert.ok(String(errors(p)[0].description).includes("limits.maxDownloadMb"), "and names the setting");
	assert.equal(read(p, "pine.json").limits.maxDownloadMb, 123);
	assert.equal(await now(), "123");
});

test("the model chosen for all agents is the model of each agent that has none of its own, here and when another hand chooses", async (t) => {
	const p = await openPage({ agents: { main: {}, own: { agent: { model: "mock/m" } }, plain: {} }, models: [{ id: "m2" }] });
	t.after(() => p.close());
	const models = () => Object.fromEntries(p.store.agents.map((a) => [a.id, a.model]));
	// The picker offers every model that can be used now, with the one in force marked.
	const choosing = p.store.chooseDefaultModel();
	await p.until(() => p.store.picker && !p.store.picker.loading && p.store.picker.items.length, "the models to choose from");
	assert.deepEqual(p.store.picker!.items.map((i) => i.value), ["mock/m", "mock/m2"]);
	assert.equal(p.store.picker!.current, "mock/m");
	p.store.picker!.done("mock/m2");
	assert.equal(await choosing, "mock/m2");
	assert.equal(read(p, "pine.json").defaults.model, "mock/m2");
	assert.deepEqual(models(), { main: "mock/m2", own: "mock/m", plain: "mock/m2" });
	assert.equal(p.toasts.at(-1)?.type, "success");
	// Another hand (the main agent's set_setting, another UI) changes it through pine: the list follows.
	await p.call("POST", "/settings", { key: "defaults.model", value: "mock/m" });
	await p.until(() => p.store.agent("plain")!.model === "mock/m", "the agents to run on the model chosen elsewhere");
	assert.deepEqual(models(), { main: "mock/m", own: "mock/m", plain: "mock/m" });
});

test("when the model the agents run on can no longer answer, Onboarding comes to the front, and the notice that says so stays until a model answers again", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const main = p.tab();
	// A provider signed in to with a key, and one of its models chosen for all agents.
	const run = await p.api.login("opencode", "api_key");
	let state = await p.api.loginState(run.id);
	await p.until(async () => (state = await p.api.loginState(run.id)).question, "the sign-in to ask for the key");
	assert.equal(state.question!.secret, true, "the key is typed into a field that does not show it");
	await p.api.loginAnswer(run.id, { answer: "sk-test-not-a-real-key-0123456789" });
	await p.until(async () => (state = await p.api.loginState(run.id)).done, "the sign-in to end");
	assert.equal(state.error, undefined);
	assert.ok(state.models!.length > 0 && state.models!.every((m) => m.startsWith("opencode/")), JSON.stringify(state.models!.slice(0, 5)));
	assert.ok(!JSON.stringify(state).includes("sk-test-not-a-real-key"), "what the sign-in says does not repeat the key");
	assert.ok("opencode" in read(p, "auth.json"));
	// A sign-in changes no agent's model: the new ones are offered for all agents, and one is picked.
	assert.equal(p.store.agent("main")!.model, "mock/m");
	const choosing = p.store.chooseDefaultModel(state.models);
	await p.until(() => p.store.picker && !p.store.picker.loading && p.store.picker.items.length, "the provider's models to choose from");
	const offered = p.store.picker!.items.map((i) => i.value);
	assert.deepEqual(offered, state.models);
	p.store.picker!.done(offered[0]);
	assert.equal(await choosing, offered[0]);
	assert.equal(p.store.agent("main")!.model, offered[0]);
	assert.equal(p.store.hasModel, true);

	// Signed out again, that model cannot answer.
	await p.api.logout("opencode");
	assert.ok(!("opencode" in read(p, "auth.json")));
	await p.store.refreshAgents();
	assert.equal(p.store.hasModel, false);
	assert.ok(p.store.agent("main")!.modelProblem, "the daemon says why the agent's model cannot answer");
	await p.until(() => p.store.active?.session === "setup", "Onboarding to come to the front");
	const setup = p.tab();
	assert.equal(p.store.isSetup(setup), true);
	await p.until(() => p.store.pins.has(setup.key), "Onboarding to be pinned");
	assert.ok(p.store.tabs.includes(main), "the conversation that was in front stays open");

	// The notice of the main agent's own conversation: kept back while Onboarding, which it points to, is in front.
	const notice = { title: "notice-title-of-the-test", description: "notice-text-of-the-test" };
	const shown = () => p.toasts.filter((x) => x.title === notice.title);
	p.store.noModelNotice(notice);
	assert.equal(shown().length, 0);
	p.store.activate(main);
	assert.equal(shown().length, 1);
	assert.equal(shown()[0].timeout, 0, "it stays until it is closed");
	// Its button leads to Onboarding, where it would only be in the way.
	(shown()[0].actionProps as { onClick: () => void }).onClick();
	await p.until(() => p.store.active === setup && shown().length === 0, "Onboarding in front again, without the notice");
	p.store.activate(main);
	assert.equal(shown().length, 1, "back on any other tab");

	// A model that answers is chosen: the notice goes by itself and does not come back.
	assert.equal(await p.store.setDefaultModel("mock/m"), true);
	assert.equal(p.store.hasModel, true);
	assert.equal(shown().length, 0);
	p.store.activate(setup);
	p.store.activate(main);
	assert.equal(shown().length, 0);
});

test("an agent without a color has none, and a preset picked for it is kept in its agent.json at once and is the color the page has for it", async (t) => {
	const p = await openPage({ agents: { main: {}, books: {} } });
	t.after(() => p.close());
	assert.equal(p.store.agent("books")!.color, undefined);
	const preset = AGENT_COLORS[1].hex;
	await p.store.colorAgent("books", preset);
	assert.equal(read(p, "agents", "books", "agent.json").color, preset);
	assert.equal(p.store.agent("books")!.color, preset);
	// The color is that agent's alone, and no theme takes it away.
	assert.equal(p.store.agent("main")!.color, undefined);
	await p.store.setTheme("github-light");
	await p.store.refreshAgents();
	assert.equal(p.store.agent("books")!.color, preset);
});

test("any other color can be set for an agent, what is no color is refused, and none takes it away again", async (t) => {
	const p = await openPage({ agents: { main: {}, books: {} } });
	t.after(() => p.close());
	await p.store.colorAgent("books", "#3366cc");
	assert.deepEqual([read(p, "agents", "books", "agent.json").color, p.store.agent("books")!.color], ["#3366cc", "#3366cc"]);
	await p.store.colorAgent("books", "bluish");
	assert.equal(errors(p).length, 1);
	assert.deepEqual([read(p, "agents", "books", "agent.json").color, p.store.agent("books")!.color], ["#3366cc", "#3366cc"]);
	await p.store.colorAgent("books", "none");
	assert.equal("color" in read(p, "agents", "books", "agent.json"), false);
	assert.equal(p.store.agent("books")!.color, undefined);
});

test("an agent's initials are kept in its agent.json as written and are what the page has for them, what is not valid is refused, and none takes it away", async (t) => {
	const p = await openPage({ agents: { main: {}, books: {} } });
	t.after(() => p.close());
	assert.equal(p.store.agent("books")!.initials, undefined);
	await p.store.initialsAgent("books", "🦊");
	assert.deepEqual([read(p, "agents", "books", "agent.json").initials, p.store.agent("books")!.initials], ["🦊", "🦊"]);
	await p.store.initialsAgent("books", "Ab");
	assert.deepEqual([read(p, "agents", "books", "agent.json").initials, p.store.agent("books")!.initials], ["Ab", "Ab"]);
	// The name is not what changed.
	assert.ok(p.store.agent("books"));
	await p.store.initialsAgent("books", "abc");
	assert.equal(errors(p).length, 1);
	assert.equal(p.store.agent("books")!.initials, "Ab");
	await p.store.initialsAgent("books", "none");
	assert.equal("initials" in read(p, "agents", "books", "agent.json"), false);
	assert.equal(p.store.agent("books")!.initials, undefined);
});

test("the page says that the browser of the web tools is missing, and that it is there once it was fetched some other way", async (t) => {
	// Where Playwright keeps its browsers is a variable of its own: a folder of the test's, empty at the start.
	const was = process.env.PLAYWRIGHT_BROWSERS_PATH;
	t.after(() => (was === undefined ? delete process.env.PLAYWRIGHT_BROWSERS_PATH : (process.env.PLAYWRIGHT_BROWSERS_PATH = was)));
	const p = await openPage({ agents: { main: {} }, boot: false, notices: true });
	t.after(() => p.close());
	const browsers = path.join(p.h.home, "browsers");
	fs.mkdirSync(browsers);
	process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;
	const places = await browserPlaces();
	if (!places) return t.skip("Playwright cannot be asked where its browser goes on this computer");
	assert.ok(places.every((place) => path.resolve(place).startsWith(path.resolve(browsers) + path.sep)), `Playwright keeps its browsers in the test's own folder: ${places}`);
	await p.store.boot();
	await p.until(() => p.store.browserChecked && p.store.browser !== undefined, "the page to know whether the browser is there");
	assert.equal(p.store.browser, false);
	await p.until(() => p.store.notice?.id === "browser", "pine's notice about the browser");
	assert.deepEqual([p.store.notice?.kind, p.store.notice?.action?.do], ["needed", "fetch-browser"], "it is put to the owner at the start");
	// Fetched in a terminal meanwhile: asked again, the page says it is there, and asks nothing.
	for (const place of places) {
		fs.mkdirSync(place, { recursive: true });
		fs.writeFileSync(path.join(place, "INSTALLATION_COMPLETE"), "");
	}
	await p.store.checkBrowser();
	await p.store.checkNotices();
	assert.equal(p.store.browser, true);
	assert.equal(p.store.notice, undefined);
});

test("how a running turn's tool calls show is pine's setting: read at the start, followed when another hand changes it, and a value it does not know is refused", async (t) => {
	const p = await openPage({ agents: { main: {} }, pine: { ui: { toolCalls: "compact" } } });
	t.after(() => p.close());
	await p.until(() => p.store.toolCalls === "compact", "the setting to be read");
	// The main agent's set_setting, another UI: through pine, which says that the setting changed.
	await p.call("POST", "/settings", { key: "ui.toolCalls", value: "extended" });
	await p.until(() => p.store.toolCalls === "extended", "the change to be followed");
	assert.equal(read(p, "pine.json").ui.toolCalls, "extended");
	await assert.rejects(p.call("POST", "/settings", { key: "ui.toolCalls", value: "everything" }));
	assert.equal(p.store.toolCalls, "extended");
	assert.equal(read(p, "pine.json").ui.toolCalls, "extended");
});

test("edits to models.json push pine/models to the page and bump LISTS so model lists reload without restart", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const { LISTS } = await p.load<typeof import("../../src/things.ts")>("things.ts");
	assert.deepEqual(await p.api.models(), ["mock/m"]);
	const before = LISTS.v;

	const file = path.join(p.h.home, "models.json");
	const data = JSON.parse(fs.readFileSync(file, "utf8"));
	data.providers.mock.models.push({
		id: "later",
		name: "Later",
		contextWindow: 128000,
		maxTokens: 4096,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	});
	fs.writeFileSync(file, JSON.stringify(data, null, 2));

	await p.until(() => LISTS.v > before, "pine/models event to bump LISTS");
	assert.deepEqual(await p.api.models(), ["mock/later", "mock/m"]);
});

test("defaults.standardSkills and per-agent standardSkills are indexed on Skills / Agent Overview and round-trip through the page API", async (t) => {
	const p = await openPage({ agents: { main: {}, worker: {} } });
	t.after(() => p.close());
	const idx = await p.load<typeof import("../../src/settings-index.ts")>("settings-index.ts");
	assert.deepEqual(idx.settingPlace("defaults.standardSkills"), { section: "skills", group: "Standard skills" });
	assert.ok(idx.AGENT_PLACES.some((x) => x.id === "standard-skills" && x.tab === "overview"));

	assert.equal((await p.api.agentDetail("worker")).defaultStandardSkills, true);
	assert.equal((await p.api.agentDetail("worker")).standardSkills, undefined);
	await p.api.updateAgent("worker", { standardSkills: false });
	assert.equal((await p.api.agentDetail("worker")).standardSkills, false);
	await p.api.setSetting("defaults.standardSkills", "false");
	assert.equal((await p.api.agentDetail("main")).defaultStandardSkills, false);
	await p.api.updateAgent("worker", { standardSkills: "default" });
	assert.equal((await p.api.agentDetail("worker")).standardSkills, undefined);
});
