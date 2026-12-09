// Runs `node --test` for desktop/ unit and page tests (plain Node, no Electron, no browser).
//   node scripts/test.mjs [node --test arguments]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { whenParentGone } from "./leash.mjs";

const root = path.resolve(import.meta.dirname, "..");
const into = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-desktop-test-")));
const temp = path.join(into, "t");
fs.mkdirSync(temp);
const failedList = path.join(into, "failed");
let child;
let leaving = false;

process.once("exit", () => {
	fs.rmSync(into, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

whenParentGone(() => {
	leaving = true;
	if (!child || child.exitCode !== null) process.exit(1);
	child.kill("SIGTERM");
	setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
});

const given = process.argv.slice(2);
const has = (flag) => given.some((a) => a === flag || a.startsWith(`${flag}=`));
const plain = !has("--test-reporter");
const reporters = plain ? ["--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${pathToFileURL(path.join(root, "scripts", "failed-files.mjs")).href}`, "--test-reporter-destination=stdout"] : [];

function run(args, env) {
	child = spawn(process.execPath, ["--test", ...reporters, ...args], { stdio: "inherit", cwd: root, env });
	return new Promise((resolve) => child.on("close", (c, signal) => resolve(c ?? (signal ? 1 : 0))));
}

const failed = () => {
	try {
		return [...new Set(fs.readFileSync(failedList, "utf8").split("\n").filter(Boolean))];
	} catch {
		return [];
	}
};
const short = (files) => files.map((f) => path.relative(root, f)).join(", ");

try {
	const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, PINE_DESKTOP_FAILED: failedList, PINE_STANDARD_SKILLS_DIR: process.env.PINE_STANDARD_SKILLS_DIR ?? path.join(temp, "no-standard-skills") };
	let code = await run(given, env);
	const files = failed();
	if (code !== 0 && plain && !leaving && files.length && files.length <= 4) {
		console.log(`\nFailed: ${short(files)}. Running ${files.length === 1 ? "it" : "them"} again, one at a time, to tell a broken test from a wait that ran out on a busy computer.\n`);
		fs.rmSync(failedList, { force: true });
		const flags = given.filter((a) => a.startsWith("--") && !a.startsWith("--test-concurrency"));
		code = await run(["--test-concurrency=1", ...flags, ...files], env);
		if (code === 0) console.log(`\nPassed alone: ${short(files)}. The failures above came with running beside other work; a test that fails this way often is worth a look all the same.`);
		else console.log(`\nFailed again, alone: ${short(failed())}.`);
	}
	process.exit(leaving ? 1 : code);
} catch (e) {
	console.error(`The tests did not run: ${e instanceof Error ? e.message : e}`);
	process.exit(1);
}
