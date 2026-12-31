#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { OpenRouter } from "@openrouter/sdk";
import {
	type ChatRequestReasoning,
	ChatRequestReasoningEffort,
} from "@openrouter/sdk/models";
import * as cheerio from "cheerio";
import dotenv from "dotenv";
import { cli, define } from "gunshi";
import { DateTime } from "luxon";
import TurndownService from "turndown";
import { createDatastore, type Database } from "./datastore";

dotenv.config();

enum SELECT_MODE {
	all = "all",
	first = "first",
}

const DEFAULT_DATE_FORMAT = "ccc., LLL. d, y 'at' ha";
const DEFAULT_MAX_ITEMS = 5;
const DEFAULT_MODEL = process.env.OPENROUTER_MODEL;
const DEFAULT_PROMPT = "Summarize this text";
const DEFAULT_REASONING_EFFORT = process.env.OPENROUTER_EFFORT_REASONING;
const DEFAULT_SELECT_MODE = SELECT_MODE.first;
const DEFAULT_SELECTORS = ["main", "body"];
const DEFAULT_TIMEZONE = process.env.TIMEZONE || "local";
const DEFAULT_TITLE = "Untitled";

export interface CondenseOptions {
	title?: string;
	contentSelector?: string;
	selectMode?: keyof typeof SELECT_MODE;
	titleSelector?: string;
	iconUrl?: string;
	dateFormat?: string;
	maxItems?: number;
	timezone?: string;
	database: Database;
	prompt?: string;
	promptFile?: string;
	model?: string;
	reasoningEffort?: ChatRequestReasoningEffort;
	verbose?: boolean;
}

interface JSONFeed {
	version: string;
	title: string;
	home_page_url: string;
	icon?: string;
	items: {
		id: string;
		title: string;
		content_text?: string;
		content_html?: string;
		date_published: string;
		url?: string;
	}[];
}

const turndown = new TurndownService();
const openRouter = new OpenRouter({ apiKey: process.env.OPENROUTER_API_KEY });

const lowercaseMeridiem = (time: string) =>
	time.replace(/([\d+\s+])([ap])m$/i, (_, before, firstLetter) => {
		return `${before}${firstLetter.toLowerCase()}.m.`;
	});

const generateSummary = async (
	content: string,
	options: { prompt: string; model: string; reasoning: ChatRequestReasoning },
) => {
	const result = await openRouter.chat.send({
		chatRequest: {
			messages: [
				{ role: "user", content: options.prompt },
				{ role: "assistant", content },
			],
			model: options.model,
			reasoning: options.reasoning,
			stream: false,
		},
	});

	if (typeof result.choices[0].message.content !== "string") {
		throw new Error("Expected a string response from the model");
	}

	return result.choices[0].message.content;
};

export const condense = async (
	url: URL,
	options: CondenseOptions,
): Promise<JSONFeed> => {
	const {
		title,
		database,
		contentSelector,
		selectMode = DEFAULT_SELECT_MODE,
		titleSelector,
		iconUrl,
		dateFormat = DEFAULT_DATE_FORMAT,
		maxItems = DEFAULT_MAX_ITEMS,
		timezone,
		prompt,
		promptFile,
		model,
		reasoningEffort,
		verbose,
	} = options;
	const datastore = await createDatastore(database);

	console.log(`Loading ${url}`);
	const response = await fetch(url);

	if (!response.ok) {
		throw new Error(
			`Failed to fetch ${url}: ${response.status} ${response.statusText}`,
		);
	}

	const text = await response.text();

	const $ = cheerio.load(text);
	const selectedContentSelector =
		contentSelector ?? DEFAULT_SELECTORS.find((s) => $(s));
	if (!selectedContentSelector) {
		throw new Error("No selector provided and no default selector found");
	}

	const content = $(selectedContentSelector);
	if (!content) {
		throw new Error("No content found");
	}

	const contentHtml =
		selectMode === "all"
			? $(content)
					.map((_, el) => $(el).html())
					.toArray()
					.join("\n\n")
			: $(content).html();

	const contentRaw = turndown.turndown(contentHtml);
	console.log(`Found "${contentRaw.substring(0, 100)}..."`);

	if (!(await datastore.has(url.toString(), contentRaw))) {
		console.log(`Summarizing new content`);
		if (promptFile && !existsSync(promptFile)) {
			throw new Error(`Prompt file "${promptFile}" does not exist`);
		}
		const selectedModel = model ?? DEFAULT_MODEL;

		if (!selectedModel) {
			throw new Error("No model specified");
		}

		const promptText = promptFile
			? readFileSync(promptFile, "utf-8")
			: prompt || DEFAULT_PROMPT;
		const reasoning: ChatRequestReasoning = {
			enabled: reasoningEffort !== "none",
			effort: reasoningEffort,
		};
		const summary = await generateSummary(contentRaw, {
			prompt: promptText,
			model: selectedModel,
			reasoning: reasoning,
		});
		const title = titleSelector ? $(titleSelector)?.text()?.trim() : null;
		if (typeof title === "undefined") {
			throw new Error("Title selector not found");
		}
		if (title === "") {
			throw new Error("Title selector found but empty");
		}
		await datastore.add(url.toString(), title, contentRaw, summary);
	}

	console.log(`Fetching summaries`);
	const summaries = await datastore.fetch(url.toString(), maxItems);

	const feed: JSONFeed = {
		version: "https://jsonfeed.org/version/1.1",
		title: title || $("title")?.text()?.trim() || DEFAULT_TITLE,
		home_page_url: url.toString(),
		items: summaries.map((s) => {
			const createdAt = DateTime.fromSQL(s.created_at, { zone: "utc" });
			if (!createdAt.isValid) {
				throw new Error(
					`Invalid created_at "${s.created_at}" for summary #${s.id}`,
				);
			}

			return {
				id: `${s.url}#${s.content_hash.substring(0, 6)}`,
				title:
					s.title ||
					lowercaseMeridiem(createdAt.setZone(timezone).toFormat(dateFormat)),
				content_text: s.summary,
				date_published: createdAt.toISO(),
			};
		}),
	};

	if (iconUrl) {
		feed.icon = iconUrl;
	} else {
		const favicon = $("link[rel='icon']")?.attr("href");
		if (favicon) {
			if (favicon.includes("://")) {
				feed.icon = favicon;
			} else {
				feed.icon = new URL(favicon, url).toString();
			}
		}
	}

	return feed;
};

const command = define({
	name: "condense",
	description: "Fetch, scrape, and summarize a URL",
	toKebab: true,
	args: {
		url: {
			type: "positional",
			description: "Fetch, scrape, and summarize the given URL",
			required: true,
		},
		title: {
			type: "string",
			description: "Title of the feed",
		},
		contentSelector: {
			type: "string",
			description: `CSS selector for the item's content (default: ${DEFAULT_SELECTORS.join(", ")})`,
		},
		selectMode: {
			type: "enum",
			description: `Select mode for the item's content, whether to select the first matching element or all elements`,
			choices: Object.values(SELECT_MODE),
			default: DEFAULT_SELECT_MODE,
		},
		titleSelector: {
			type: "string",
			description: `CSS selector for the item's title (default: ${DEFAULT_SELECTORS.join(", ")})`,
		},
		iconUrl: {
			type: "string",
			description: "URL of the feed's icon",
		},
		dateFormat: {
			type: "string",
			description: `Datetime format for the feed items' titles`,
			default: DEFAULT_DATE_FORMAT,
		},
		maxItems: {
			type: "number",
			description: `Maximum number of items in the feed`,
			default: DEFAULT_MAX_ITEMS,
		},
		timezone: {
			type: "string",
			description: "Timezone used for the feed's titles",
			default: DEFAULT_TIMEZONE,
		},
		databaseFile: {
			type: "string",
			description: "Path to the database (SQLite) file",
			default: "cache.sqlite3",
		},
		prompt: {
			type: "string",
			description: "The prompt to use to generate the summary",
			conflicts: "promptFile",
		},
		promptFile: {
			type: "string",
			description: "Path to the prompt file",
			conflicts: "prompt",
		},
		model: {
			type: "string",
			description: "Model to use for the summary",
		},
		reasoningEffort: {
			type: "enum",
			description: "Reasoning to use for the summary",
			choices: Object.values(ChatRequestReasoningEffort),
			default: DEFAULT_REASONING_EFFORT,
		},
		verbose: {
			type: "boolean",
			short: "v",
			description: "Run with verbose logging",
		},
	},
	run: async ({ values }) => {
		const url = new URL(values.url);
		const database = new DatabaseSync(values.databaseFile);
		const feed = await condense(url, { ...values, database });
		process.stdout.write(JSON.stringify(feed, null, 2));
	},
});

cli(process.argv.slice(2), command);
