import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mapToolArgs, mcpToolParameters } from "../src/index.ts";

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

describe("bash timeout schema description", () => {
	const piBashSchema = {
		type: "object",
		properties: {
			command: { type: "string", description: "Bash command to execute" },
			timeout: { type: "number", description: "Timeout in seconds (optional, no default timeout)" },
		},
		required: ["command"],
	};

	it("tells Claude the bash timeout is in seconds", () => {
		const schema = mcpToolParameters("bash", piBashSchema);
		assert.match(schema.properties.timeout.description, /seconds, not milliseconds/);
		assert.match(schema.properties.timeout.description, /Values of 10000 or more are read as milliseconds/);
		assert.equal(schema.properties.timeout.type, "number");
		assert.deepEqual(schema.properties.command, piBashSchema.properties.command);
		assert.deepEqual(schema.required, ["command"]);
	});

	it("does not change Pi's schema object", () => {
		mcpToolParameters("bash", piBashSchema);
		assert.equal(piBashSchema.properties.timeout.description, "Timeout in seconds (optional, no default timeout)");
	});

	it("leaves other tools' schemas alone", () => {
		assert.equal(mcpToolParameters("read", piBashSchema), piBashSchema);
	});
});
