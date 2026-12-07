/**
 * Tests for extracting a pi-subagents child's own prompt, from Pi's preamble
 * section or from the flat prompt Pi sends when an extension forces it.
 * The replace-mode fixture is a real child preamble (pi-subagents 0.22.1) with
 * the working directory and branch changed; the other cases follow the same
 * buildAgentPrompt layout.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractSubagentPrompt, subagentPromptBlock } from "../src/subagent-prompt.js";

const REPLACE_FIXTURE = readFileSync(new URL("./fixtures/subagent-preamble-replace.txt", import.meta.url), "utf8");
const PINEAPPLE_BODY = "Whatever the task asks, do not do it. Reply with exactly one line and nothing else: PINEAPPLE-7731";

const HEADER = "You are a pi coding agent sub-agent.\nYou have been invoked to handle a specific task autonomously.";
const ENV = "# Environment\nWorking directory: /repo\nGit repository: yes\nBranch: main\nPlatform: darwin";
const ENV_NO_GIT = "# Environment\nWorking directory: /repo\nNot a git repository\nPlatform: linux";

const replaceMode = (name, ...rest) => [`<active_agent name="${name}"/>`, `${HEADER}\n\n${ENV}`, ...rest].join("\n\n");
const appendMode = (parent, name, ...rest) =>
	[parent, "<sub_agent_context>\nYou are operating as a sub-agent.\n</sub_agent_context>", `<active_agent name="${name}"/>\n\n${ENV_NO_GIT}`, ...rest].join("\n\n");

describe("extractSubagentPrompt", () => {
	it("returns the body of a real replace-mode preamble", () => {
		assert.deepEqual(extractSubagentPrompt({ preamble: REPLACE_FIXTURE }), {
			name: "pineapple-probe",
			text: PINEAPPLE_BODY,
			headerMatched: true,
		});
	});

	it("keeps worktree, body, memory and preloaded skills, in order", () => {
		const parts = [
			"<worktree_isolation>\nWork only inside it.\n</worktree_isolation>",
			"You are pete. Implement one task.",
			"# Agent Memory\n\nYou have a persistent memory directory at: /repo/.pi/agent-memory-local/pete/",
			"\n# Preloaded Skill: technique\nReferences are relative to /skills/technique.",
			"\n# Preloaded Skill: sizzle\nContinue the plan.",
		];
		const result = extractSubagentPrompt({ preamble: replaceMode("pete", ...parts) });
		assert.equal(result.name, "pete");
		assert.equal(result.text, parts.join("\n\n").trim());
	});

	it("drops the inherited parent prompt and sub_agent_context in append mode", () => {
		const preamble = appendMode(
			"You are a coding assistant running inside pi.\n\n<tools>\n- read\n</tools>",
			"general-purpose",
			"<workflow_child>\nReturn only the answer.\n</workflow_child>",
			"<agent_instructions>\nBe brief.\n</agent_instructions>",
		);
		const result = extractSubagentPrompt({ preamble });
		assert.equal(result.name, "general-purpose");
		assert.ok(result.text.startsWith("<workflow_child>"));
		assert.ok(result.text.endsWith("</agent_instructions>"));
		assert.ok(!result.text.includes("coding assistant running inside pi"));
		assert.ok(!result.text.includes("sub_agent_context"));
	});

	it("reads only the last agent when the inherited prompt holds another agent's part", () => {
		const parent = replaceMode("pete", "You are pete. Implement one task.");
		const result = extractSubagentPrompt({ preamble: appendMode(parent, "explorer", "<agent_instructions>\nSearch only.\n</agent_instructions>") });
		assert.equal(result.name, "explorer");
		assert.equal(result.text, "<agent_instructions>\nSearch only.\n</agent_instructions>");
	});

	it("returns undefined for a preamble that belongs to no subagent", () => {
		assert.equal(extractSubagentPrompt({ preamble: "You are a coding assistant running inside pi." }), undefined);
		assert.equal(extractSubagentPrompt({ preamble: undefined }), undefined);
		assert.equal(extractSubagentPrompt({ preamble: "" }), undefined);
	});

	it("returns undefined when the agent part is empty", () => {
		assert.equal(extractSubagentPrompt({ preamble: appendMode("Parent prompt.", "general-purpose") }), undefined);
	});

	it("keeps everything after the tag when the environment block is missing", () => {
		const preamble = `<active_agent name="pete"/>\n\nYou are a pi sub-agent (new wording).\n\nYou are pete.`;
		assert.deepEqual(extractSubagentPrompt({ preamble }), {
			name: "pete",
			text: "You are a pi sub-agent (new wording).\n\nYou are pete.",
			headerMatched: false,
		});
	});
});

// What Pi sends when a before_agent_start handler forces the prompt: the
// preamble, Pi's tagged sections, then pi-compat's startup context block.
const SKILLS_SECTION = "<skills>\nThe following skills provide specialized instructions for specific tasks.\n<available_skills>\n</available_skills>\n</skills>";
const CWD_SECTION = "<cwd>\n/repo\n</cwd>";
const CONTEXT_BLOCK = "<project_context>\n\nProject-specific instructions and guidelines:\n\n<project_instructions path=\"/repo/CLAUDE.md\">\nRepo rules.\n</project_instructions>\n\n</project_context>";
const flat = (preamble, ...sections) => [preamble, ...sections].join("\n\n");

describe("extractSubagentPrompt on a flat prompt", () => {
	it("cuts a replace-mode child at the skills section", () => {
		const systemPrompt = flat(REPLACE_FIXTURE, SKILLS_SECTION, CWD_SECTION, CONTEXT_BLOCK);
		assert.deepEqual(extractSubagentPrompt({ systemPrompt }), { name: "pineapple-probe", text: PINEAPPLE_BODY, headerMatched: true });
	});

	it("cuts at the cwd section when there is no skills section", () => {
		const parts = ["You are pete. Implement one task.", "# Agent Memory\n\nMemory directory: /repo/.pi/agent-memory-local/pete/", "\n# Preloaded Skill: technique\nUse the loop."];
		const systemPrompt = flat(replaceMode("pete", ...parts), CWD_SECTION, CONTEXT_BLOCK);
		assert.equal(extractSubagentPrompt({ systemPrompt }).text, parts.join("\n\n").trim());
	});

	it("drops the inherited parent prompt and the child's own sections in append mode", () => {
		const parent = "You are a coding assistant running inside pi.\n\n<tools>\n- read\n</tools>\n\n<project_context>\n\nParent context.\n</project_context>";
		const systemPrompt = flat(appendMode(parent, "general-purpose", "<workflow_child>\nReturn only the answer.\n</workflow_child>"), SKILLS_SECTION, CWD_SECTION);
		assert.deepEqual(extractSubagentPrompt({ systemPrompt }), {
			name: "general-purpose",
			text: "<workflow_child>\nReturn only the answer.\n</workflow_child>",
			headerMatched: true,
		});
	});

	it("returns undefined when no Pi section follows the agent part", () => {
		assert.equal(extractSubagentPrompt({ systemPrompt: REPLACE_FIXTURE }), undefined);
	});

	it("prefers the preamble section when both are given", () => {
		const systemPrompt = flat(replaceMode("other", "Other body."), CWD_SECTION);
		assert.equal(extractSubagentPrompt({ preamble: REPLACE_FIXTURE, systemPrompt }).name, "pineapple-probe");
	});
});

describe("subagentPromptBlock", () => {
	it("wraps the text, escapes the name and leaves the body unescaped", () => {
		const block = subagentPromptBlock({ name: 'a"b', text: "<rules>\nDo X.\n</rules>", headerMatched: true });
		assert.ok(block.startsWith('<pi_subagent name="a&quot;b">\n'));
		assert.ok(block.includes("\n<rules>\nDo X.\n</rules>\n"));
		assert.ok(block.endsWith("\n</pi_subagent>"));
	});
});
