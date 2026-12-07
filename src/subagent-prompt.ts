// A pi-subagents child's own prompt, for forwarding to Claude Code.
//
// pi-subagents writes the child's whole system prompt into Pi's `preamble`
// section: an `<active_agent name="…"/>` tag, a fixed header, an environment
// block, then the agent's part (worktree and workflow blocks, the agent body,
// its memory block and each preloaded skill). The bridge otherwise forwards
// only CLAUDE.md and the skills listing, so without this the child runs
// without its definition.
//
// The provider sees the `preamble` section only when no extension forces the
// prompt. When a `before_agent_start` handler returns a `systemPrompt` (as
// pi-compat's context bindings do), Pi sends one flat string, and the agent's
// part ends where Pi's first tagged section after it begins.

import { escapeXmlAttr } from "./prompt-context.js";

export interface SubagentPrompt {
	name: string;
	text: string;
	/** False when the environment block was not found, so `text` may hold Pi's header too. */
	headerMatched: boolean;
}

const ACTIVE_AGENT = /^<active_agent name="([^"]+)"\/>$/gm;
const REPLACE_HEADER = /^\s*You are a pi coding agent sub-agent\.\nYou have been invoked to handle a specific task autonomously\.\s*/;
const ENV_BLOCK = /^\s*# Environment\n(?:[^\n]*\n){0,4}?Platform: [^\n]*/;
/** Pi's sections that can follow the preamble, in render order. `cwd` is always rendered. */
const PI_SECTION_AFTER_PREAMBLE = /\n\n<(?:addendum|project_context|skills|cwd)>\n/;

/**
 * The agent's part of a pi-subagents child's prompt, or undefined when the
 * prompt belongs to no subagent, the agent's part is empty, or a flat prompt
 * has no Pi section to mark where the agent's part ends.
 *
 * Uses the `preamble` section when the provider received it, and otherwise
 * the flat system prompt, cut at Pi's first tagged section after the tag.
 *
 * Reads after the last `<active_agent>` tag: an append-mode child copies its
 * parent's prompt, including any agent part the parent had, before its own tag.
 * If the environment block is missing (pi-subagents changed its layout), keeps
 * everything after the tag rather than drop the definition.
 */
export function extractSubagentPrompt({ preamble, systemPrompt }: { preamble?: string; systemPrompt?: string }): SubagentPrompt | undefined {
	const source = preamble ?? systemPrompt;
	if (!source) return undefined;
	let last: RegExpExecArray | undefined;
	for (const match of source.matchAll(ACTIVE_AGENT)) last = match;
	if (!last) return undefined;
	let afterTag = source.slice(last.index + last[0].length);
	if (preamble === undefined) {
		const end = PI_SECTION_AFTER_PREAMBLE.exec(afterTag);
		if (!end) return undefined;
		afterTag = afterTag.slice(0, end.index);
	}
	const afterHeader = afterTag.replace(REPLACE_HEADER, "");
	const env = ENV_BLOCK.exec(afterHeader);
	const headerMatched = env !== null;
	const text = (headerMatched ? afterHeader.slice(env[0].length) : afterTag).trim();
	if (!text) return undefined;
	return { name: last[1], text, headerMatched };
}

/** The block appended to Claude Code's system prompt. The text is not escaped: bodies hold XML-like tags. */
export function subagentPromptBlock({ name, text }: SubagentPrompt): string {
	return [
		`<pi_subagent name="${escapeXmlAttr(name)}">`,
		`This session is the ${name} subagent. Its definition follows. Where it conflicts with the general guidance above, follow the definition.`,
		"",
		text,
		"</pi_subagent>",
	].join("\n");
}
