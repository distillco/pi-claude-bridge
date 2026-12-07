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
// The bridge's model list takes Opus 4.7's price from the installed pi-ai.
const OPUS_ID = "claude-opus-4-7";
const opusCost = getModels("anthropic").find((m) => m.id === OPUS_ID).cost;
const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function messageStart(servingModel) {
	ctx().currentPiStream = { push() {}, end() {} };
	processStreamEvent({
		type: "stream_event",
		event: { type: "message_start", message: { model: servingModel, usage } },
	}, new Map(), fable);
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
});
