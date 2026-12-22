/**
 * Tests for MODELS construction + resolveModelId.
 * Pins: opus shortcut resolves to whichever opus is first in MODEL_IDS_IN_ORDER,
 * projection strips pi-ai's baseUrl/api/provider/headers, and ordering is preserved.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { FABLE_FALLBACK_MODEL_ID, FABLE_MODEL_ID, MODEL_IDS_IN_ORDER, buildModels, fallbackModelForPrimaryModel, modelDisplayName, resolveModelId, servingModelCost } from "../src/models.js";

// Simulated pi-ai registry entry — extra fields mimic the ones pi-ai exposes
// that must not leak into the provider-registered MODELS array.
const mockPiAiModel = (id) => ({
	id, name: id, reasoning: true, input: ["text"], cost: { input: 1, output: 1 },
	contextWindow: 200000, maxTokens: 8000,
	thinkingLevelMap: { xhigh: id === "claude-opus-4-8" ? "xhigh" : "max" },
	// Leaky fields that should be stripped by the projection:
	baseUrl: "https://api.anthropic.com", api: "anthropic", provider: "anthropic",
	headers: { "x-api-key": "LEAK" },
});

describe("MODELS projection", () => {
	it("strips baseUrl/api/provider/headers", () => {
		const models = buildModels(MODEL_IDS_IN_ORDER.map(mockPiAiModel));
		for (const m of models) {
			assert.equal(m.baseUrl, undefined);
			assert.equal(m.api, undefined);
			assert.equal(m.provider, undefined);
			assert.equal(m.headers, undefined);
		}
	});

	it("preserves MODEL_IDS_IN_ORDER ordering", () => {
		const models = buildModels(MODEL_IDS_IN_ORDER.map(mockPiAiModel));
		assert.deepEqual(models.map((m) => m.id), MODEL_IDS_IN_ORDER);
	});

	it("lists Fable 5.2, 5.1 and 5, then the newest Opus models", () => {
		const models = buildModels(MODEL_IDS_IN_ORDER.map(mockPiAiModel));
		assert.deepEqual(models.slice(0, 7).map((m) => m.id), ["claude-fable-5-2", "claude-fable-5-1", FABLE_MODEL_ID, "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", FABLE_FALLBACK_MODEL_ID]);
	});

	it("fills bridge-owned future IDs missing from pi-ai and drops unknown missing IDs", () => {
		const models = buildModels([mockPiAiModel("claude-haiku-4-5")]);
		assert.deepEqual(models.map((m) => m.id), ["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5", "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5"]);
		for (const [id, name] of [["claude-fable-5-2", "Claude Fable 5.2"], ["claude-fable-5-1", "Claude Fable 5.1"], ["claude-opus-5-5", "Claude Opus 5.5"], ["claude-opus-5", "Claude Opus 5"], ["claude-sonnet-5-5", "Claude Sonnet 5.5"], ["claude-sonnet-5", "Claude Sonnet 5"], ["claude-haiku-5-5", "Claude Haiku 5.5"]]) {
			const m = models.find((model) => model.id === id);
			assert.equal(m?.name, name);
			assert.equal(m?.contextWindow, 1000000);
			assert.equal(m?.maxTokens, 128000);
			assert.deepEqual(m?.thinkingLevelMap, { xhigh: "xhigh" });
		}
		assert.equal(models.find((m) => m.id === "claude-fable-5")?.name, "Claude Fable 5");
		assert.equal(models.find((m) => m.id === "claude-fable-5")?.contextWindow, 1000000);
		assert.equal(models.find((m) => m.id === "claude-opus-4-8")?.maxTokens, 128000);
	});

	it("gives the 5.6 fallback entries the same thinking levels pi-ai gives 5.5", () => {
		const models = buildModels([]);
		for (const [id, name] of [["claude-opus-5-6", "Claude Opus 5.6"], ["claude-sonnet-5-6", "Claude Sonnet 5.6"]]) {
			const m = models.find((model) => model.id === id);
			assert.equal(m?.name, name);
			assert.equal(m?.contextWindow, 1000000);
			assert.equal(m?.maxTokens, 128000);
			assert.deepEqual(getSupportedThinkingLevels(m), ["low", "medium", "high", "xhigh", "max"]);
		}
	});

	it("prefers pi-ai metadata over bridge fallback metadata", () => {
		const models = buildModels([{
			...mockPiAiModel("claude-fable-5"),
			name: "Registry Fable",
			contextWindow: 123,
			maxTokens: 456,
			thinkingLevelMap: { xhigh: "max" },
		}]);
		const fable = models.find((m) => m.id === "claude-fable-5");
		assert.equal(fable?.name, "Registry Fable");
		assert.equal(fable?.contextWindow, 123);
		assert.equal(fable?.maxTokens, 456);
		assert.deepEqual(fable?.thinkingLevelMap, { xhigh: "max" });
	});

	it("keeps pi-ai's cost for a model pi-ai lists", () => {
		const cost = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
		const models = buildModels([{ ...mockPiAiModel("claude-opus-5-5"), cost }]);
		assert.deepEqual(models.find((m) => m.id === "claude-opus-5-5")?.cost, cost);
	});

	it("gives zero cost to a model only FALLBACK_MODELS lists", () => {
		const models = buildModels([mockPiAiModel("claude-haiku-4-5")]);
		assert.deepEqual(models.find((m) => m.id === "claude-fable-5-2")?.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	});

	it("preserves pi-ai thinkingLevelMap for per-model effort mapping", () => {
		const models = buildModels(MODEL_IDS_IN_ORDER.map(mockPiAiModel));
		assert.deepEqual(models.find((m) => m.id === "claude-opus-4-8")?.thinkingLevelMap, { xhigh: "xhigh" });
	});
});

describe("resolveModelId", () => {
	const models = buildModels(MODEL_IDS_IN_ORDER.map(mockPiAiModel));

	it("opus shortcut resolves to claude-opus-5-6 (first opus in order)", () => {
		assert.equal(resolveModelId(models, "opus"), "claude-opus-5-6");
	});

	it("fable shortcut resolves to claude-fable-5-2 (first fable in order)", () => {
		assert.equal(resolveModelId(models, "fable"), "claude-fable-5-2");
	});

	it("sonnet shortcut resolves to claude-sonnet-5-6 (first sonnet in order)", () => {
		assert.equal(resolveModelId(models, "sonnet"), "claude-sonnet-5-6");
	});

	it("haiku shortcut resolves to claude-haiku-5-5 (first haiku in order)", () => {
		assert.equal(resolveModelId(models, "haiku"), "claude-haiku-5-5");
	});

	it("exact IDs win over longer IDs that contain them", () => {
		assert.equal(resolveModelId(models, "claude-opus-5"), "claude-opus-5");
		assert.equal(resolveModelId(models, "claude-fable-5"), "claude-fable-5");
		assert.equal(resolveModelId(models, "claude-fable-5-1"), "claude-fable-5-1");
		assert.equal(resolveModelId(models, "claude-opus-5-5"), "claude-opus-5-5");
		assert.equal(resolveModelId(models, "claude-opus-5-6"), "claude-opus-5-6");
		assert.equal(resolveModelId(models, "claude-sonnet-5"), "claude-sonnet-5");
		assert.equal(resolveModelId(models, "claude-sonnet-5-5"), "claude-sonnet-5-5");
		assert.equal(resolveModelId(models, "claude-sonnet-5-6"), "claude-sonnet-5-6");
		assert.equal(resolveModelId(models, "claude-haiku-4-5"), "claude-haiku-4-5");
		assert.equal(resolveModelId(models, "claude-haiku-5-5"), "claude-haiku-5-5");
	});

	it("full ID passes through unchanged", () => {
		assert.equal(resolveModelId(models, "claude-opus-4-6"), "claude-opus-4-6");
	});

	it("falls through to input when no match", () => {
		assert.equal(resolveModelId(models, "gpt-9"), "gpt-9");
	});

	it("configures Opus 4.8 availability fallback for Fable models only", () => {
		assert.equal(fallbackModelForPrimaryModel(FABLE_MODEL_ID), FABLE_FALLBACK_MODEL_ID);
		assert.equal(fallbackModelForPrimaryModel("claude-fable-5-1"), FABLE_FALLBACK_MODEL_ID);
		assert.equal(fallbackModelForPrimaryModel("claude-fable-5-2"), FABLE_FALLBACK_MODEL_ID);
		assert.equal(fallbackModelForPrimaryModel("claude-opus-5-5"), undefined);
		assert.equal(fallbackModelForPrimaryModel(FABLE_FALLBACK_MODEL_ID), undefined);
		assert.equal(fallbackModelForPrimaryModel("claude-sonnet-4-6"), undefined);
	});
});

describe("modelDisplayName", () => {
	it("names refusal-fallback notices without the Claude prefix", () => {
		assert.equal(modelDisplayName("claude-fable-5-2"), "Fable 5.2");
		assert.equal(modelDisplayName("claude-opus-5"), "Opus 5");
		assert.equal(modelDisplayName("claude-opus-4-8"), "Opus 4.8");
		assert.equal(modelDisplayName("claude-unknown-9"), "claude-unknown-9");
	});
});

describe("servingModelCost", () => {
	const opus = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
	const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const models = [
		{ id: FABLE_MODEL_ID, cost: { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 } },
		{ id: FABLE_FALLBACK_MODEL_ID, cost: opus },
		{ id: "claude-unpriced", cost: zero },
	];

	it("returns the serving model's price for a Fable request that Opus serves", () => {
		assert.deepEqual(servingModelCost(models, FABLE_MODEL_ID, FABLE_FALLBACK_MODEL_ID), opus);
	});

	it("returns undefined when the requested model serves the call", () => {
		assert.equal(servingModelCost(models, FABLE_MODEL_ID, FABLE_MODEL_ID), undefined);
		assert.equal(servingModelCost(models, FABLE_MODEL_ID, undefined), undefined);
	});

	it("matches a serving id that carries a -YYYYMMDD date suffix", () => {
		assert.deepEqual(servingModelCost(models, FABLE_MODEL_ID, `${FABLE_FALLBACK_MODEL_ID}-20251001`), opus);
		assert.equal(servingModelCost(models, FABLE_MODEL_ID, `${FABLE_MODEL_ID}-20251001`), undefined);
	});

	it("returns undefined for an unknown or unpriced serving model", () => {
		assert.equal(servingModelCost(models, FABLE_MODEL_ID, "claude-unlisted-9"), undefined);
		assert.equal(servingModelCost(models, FABLE_MODEL_ID, "claude-unpriced"), undefined);
	});
});
