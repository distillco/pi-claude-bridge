import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mapToolArgs } from "../src/index.ts";

describe("bash timeout mapping", () => {
	const timeoutFor = (args) => mapToolArgs("bash", { command: "true", ...args }).timeout;

	it("converts millisecond timeouts of 10,000 or more to seconds", () => {
		assert.equal(timeoutFor({ timeout: 120000 }), 120);
		assert.equal(timeoutFor({ timeout: 600000 }), 600);
	});

	it("leaves second-sized timeouts unchanged", () => {
		assert.equal(timeoutFor({ timeout: 1800 }), 1800);
		assert.equal(timeoutFor({ timeout: 60 }), 60);
	});

	it("defaults a missing timeout to 120 seconds", () => {
		assert.equal(timeoutFor({}), 120);
	});

	it("leaves other tools' timeout args alone", () => {
		assert.equal(mapToolArgs("read", { file_path: "a", timeout: 120000 }).timeout, 120000);
	});
});
