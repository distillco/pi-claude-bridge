// A pi-subagents child's own prompt, for forwarding to Claude Code.
//
// pi-subagents writes the child's whole system prompt into Pi's `preamble`
// section: an `<active_agent name="…"/>` tag, a fixed header, an environment
// block, then the agent's part (worktree and workflow blocks, the agent body,
// its memory block and each preloaded skill). The bridge otherwise forwards
// only CLAUDE.md and the skills listing, so without this the child runs
// without its definition.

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

/**
 * The agent's part of a pi-subagents child's preamble, or undefined when the
 * preamble belongs to no subagent or the agent's part is empty.
 *
 * Reads after the last `<active_agent>` tag: an append-mode child copies its
 * parent's prompt, including any agent part the parent had, before its own tag.
 * If the environment block is missing (pi-subagents changed its layout), keeps
 * everything after the tag rather than drop the definition.
 */
export function extractSubagentPrompt(preamble?: string): SubagentPrompt | undefined {
	if (!preamble) return undefined;
	let last: RegExpExecArray | undefined;
	for (const match of preamble.matchAll(ACTIVE_AGENT)) last = match;
	if (!last) return undefined;
	const afterTag = preamble.slice(last.index + last[0].length);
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
