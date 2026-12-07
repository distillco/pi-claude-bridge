/**
 * Claude Code can serve a call on a fallback model, such as Opus when Fable is
 * overloaded. updateUsage prices each call at the serving model, so a Fable
 * request that Opus serves is recorded at Opus's price.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getModels } from "@earendil-works/pi-ai";
import { processAssistantMessage, processStreamEvent } from "../src/index.ts";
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
