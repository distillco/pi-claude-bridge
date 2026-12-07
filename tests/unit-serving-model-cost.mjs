/**
 * Claude Code can serve a call on a fallback model, such as Opus when Fable is
 * overloaded. updateUsage prices each call at the serving model, so a Fable
 * request that Opus serves is recorded at Opus's price. needsModelReselect
 * tells the bridge to record Fable again, so a resumed session reopens on it.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getModels } from "@earendil-works/pi-ai";
import bridgeExtension, { needsModelReselect, processAssistantMessage, processStreamEvent } from "../src/index.ts";
import { ctx, resetStack } from "../src/query-state.ts";

const fable = {
	api: "claude-bridge",
	provider: "claude-bridge",
	id: "claude-fable-5",
	cost: { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
};
// Opus 4.8 serves Fable requests when Fable is overloaded. The bridge's model
// list takes its price from the installed pi-ai.
const OPUS_ID = "claude-opus-4-8";
const opusCost = getModels("anthropic").find((m) => m.id === OPUS_ID).cost;
const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function sendStreamEvent(event) {
	processStreamEvent({ type: "stream_event", event }, new Map(), fable);
}

function messageStart(servingModel) {
	ctx().currentPiStream = { push() {}, end() {} };
	sendStreamEvent({ type: "message_start", message: { model: servingModel, usage } });
}

// message_start names the requested model; a `fallback` content block names
// the serving model.
function startStreamedFallback(servingModel) {
	ctx().currentPiStream = { push() {}, end() {} };
	sendStreamEvent({ type: "message_start", message: { model: fable.id } });
	sendStreamEvent({ type: "content_block_start", index: 0, content_block: { type: "fallback", to: { model: servingModel } } });
}

function sendUsage() {
	sendStreamEvent({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage });
}

function streamedFallback(servingModel) {
	startStreamedFallback(servingModel);
	sendUsage();
}

// Claude Code yields a per-block assistant message for the text block. It names
// the requested model and must not set the serving model back before the usage
// arrives.
function streamedFallbackThenText(servingModel) {
	startStreamedFallback(servingModel);
	sendStreamEvent({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } });
	sendStreamEvent({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "ok" } });
	sendStreamEvent({ type: "content_block_stop", index: 1 });
	processAssistantMessage({
		type: "assistant",
		message: { model: fable.id, content: [{ type: "text", text: "ok" }] },
	}, fable, new Map());
	sendUsage();
}

// A call that did not stream: the assistant message carries a `fallback` block
// that names the serving model, then the message's usage.
function nonStreamedFallback(servingModel) {
	ctx().currentPiStream = { push() {}, end() {} };
	processAssistantMessage({
		type: "assistant",
		message: {
			model: fable.id,
			content: [
				{ type: "fallback", to: { model: servingModel } },
				{ type: "text", text: "ok" },
			],
			usage,
		},
	}, fable, new Map());
}

describe("serving-model pricing", () => {
	beforeEach(() => {
		resetStack();
		ctx().resetTurnState(fable);
	});

	it("prices a Fable request that Opus serves at Opus's price", () => {
		messageStart(OPUS_ID);
		const { cost } = ctx().turnOutput.usage;
		assert.equal(ctx().turnOutput.model, OPUS_ID);
		assert.equal(cost.input, opusCost.input);
		assert.equal(cost.output, opusCost.output);
		assert.equal(cost.total, opusCost.input + opusCost.output);
	});

	it("prices a call the requested model serves at the requested price", () => {
		messageStart(fable.id);
		assert.equal(ctx().turnOutput.usage.cost.total, fable.cost.input + fable.cost.output);
	});

	it("keeps the requested price when the serving model is unknown", () => {
		messageStart("claude-unlisted-9");
		assert.equal(ctx().turnOutput.model, "claude-unlisted-9");
		assert.equal(ctx().turnOutput.usage.cost.total, fable.cost.input + fable.cost.output);
	});

	it("prices a non-streamed call at the model its fallback block names", () => {
		nonStreamedFallback(OPUS_ID);
		const { cost } = ctx().turnOutput.usage;
		assert.equal(ctx().turnOutput.model, OPUS_ID);
		assert.equal(cost.total, opusCost.input + opusCost.output);
	});

	it("prices a streamed call at the model its fallback block names", () => {
		streamedFallback(OPUS_ID);
		const { cost } = ctx().turnOutput.usage;
		assert.equal(ctx().turnOutput.model, OPUS_ID);
		assert.equal(cost.total, opusCost.input + opusCost.output);
	});

	it("keeps the fallback model when a streamed per-block message names the requested model", () => {
		streamedFallbackThenText(OPUS_ID);
		const { cost } = ctx().turnOutput.usage;
		assert.equal(ctx().turnOutput.model, OPUS_ID);
		assert.equal(cost.total, opusCost.input + opusCost.output);
	});

	it("prices a call served by a dated model id at that model's price", () => {
		messageStart(`${OPUS_ID}-20260101`);
		assert.equal(ctx().turnOutput.usage.cost.total, opusCost.input + opusCost.output);
	});
});

// Pi restores a resumed session's model from the last model_change or
// assistant message on the branch. The message keeps the serving model, so the
// bridge records the selected model again when they differ.
describe("model reselect after a served-by-fallback message", () => {
	const modelChange = (modelId) => ({ type: "model_change", provider: "claude-bridge", modelId });
	const messageEntry = (message) => ({ type: "message", message });
	const userEntry = messageEntry({ role: "user", content: "hi" });

	beforeEach(() => {
		resetStack();
		ctx().resetTurnState(fable);
	});

	it("reselects the requested model after a streamed fallback", () => {
		streamedFallback(OPUS_ID);
		const branch = [modelChange(fable.id), userEntry, messageEntry(ctx().turnOutput)];
		assert.equal(ctx().turnOutput.model, OPUS_ID);
		assert.equal(ctx().turnOutput.usage.cost.total, opusCost.input + opusCost.output);
		assert.equal(needsModelReselect(branch, fable), true);
	});

	it("does not reselect when the requested model served the last call", () => {
		messageStart(fable.id);
		assert.equal(needsModelReselect([modelChange(fable.id), userEntry, messageEntry(ctx().turnOutput)], fable), false);
	});

	it("does not reselect when a model_change follows the fallback message", () => {
		messageStart(OPUS_ID);
		const branch = [modelChange(fable.id), userEntry, messageEntry(ctx().turnOutput), modelChange(fable.id)];
		assert.equal(needsModelReselect(branch, fable), false);
	});

	it("does not reselect when the selected model is from another provider", () => {
		messageStart(OPUS_ID);
		const branch = [userEntry, messageEntry(ctx().turnOutput)];
		assert.equal(needsModelReselect(branch, { ...fable, provider: "anthropic" }), false);
	});

	it("does not reselect after a message from another provider", () => {
		messageStart(OPUS_ID);
		const branch = [userEntry, messageEntry({ ...ctx().turnOutput, provider: "anthropic" })];
		assert.equal(needsModelReselect(branch, fable), false);
	});

	// Pi restores a model by exact id and the bridge lists only undated ids, so a
	// dated id on the last message needs the selected model recorded again.
	it("reselects when the selected model served the call under a dated id", () => {
		messageStart(`${fable.id}-20260101`);
		assert.equal(needsModelReselect([userEntry, messageEntry(ctx().turnOutput)], fable), true);
	});
});

// The agent_end handler records the selected model again and keeps the
// session's thinking level, which setModel resets to the model's default.
describe("agent_end model reselect", () => {
	const handlers = new Map();
	const calls = [];
	let setModelResult = true;
	const fakePi = {
		on: (name, handler) => handlers.set(name, handler),
		registerCommand() {},
		registerProvider() {},
		appendEntry() {},
		getThinkingLevel: () => { calls.push(["getThinkingLevel"]); return "high"; },
		setThinkingLevel: (level) => calls.push(["setThinkingLevel", level]),
		setModel: async (model) => { calls.push(["setModel", model.id]); return setModelResult; },
	};
	bridgeExtension(fakePi);

	const host = (branch) => ({
		model: fable,
		ui: { notify() {} },
		sessionManager: { getSessionId: () => "agent-end-test", getBranch: () => branch },
	});
	const fallbackBranch = [
		{ type: "model_change", provider: "claude-bridge", modelId: fable.id },
		{ type: "message", message: { role: "assistant", provider: "claude-bridge", model: OPUS_ID } },
	];

	beforeEach(() => {
		calls.length = 0;
		setModelResult = true;
	});

	it("reselects the model and restores the thinking level after a fallback", async () => {
		await handlers.get("agent_end")({ type: "agent_end" }, host(fallbackBranch));
		assert.deepEqual(calls, [["getThinkingLevel"], ["setModel", fable.id], ["setThinkingLevel", "high"]]);
	});

	it("leaves the session alone when the selected model served the last call", async () => {
		const branch = [{ type: "message", message: { role: "assistant", provider: "claude-bridge", model: fable.id } }];
		await handlers.get("agent_end")({ type: "agent_end" }, host(branch));
		assert.deepEqual(calls, []);
	});

	it("leaves the thinking level alone when setModel refuses", async () => {
		setModelResult = false;
		await handlers.get("agent_end")({ type: "agent_end" }, host(fallbackBranch));
		assert.deepEqual(calls, [["getThinkingLevel"], ["setModel", fable.id]]);
	});
});
