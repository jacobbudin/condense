# Condense

Condense scrapes and summarizes web content into a [JSON Feed](https://jsonfeed.org/).

## Technologies

- TypeScript
- SQLite

## How It Works

In a nutshell:

1. Provide the URL and an optional query selector that contains the content you want to summarize
2. The content is scraped, and if it's changed, the content is summarized using an OpenRouter model of your choice
3. The most recent summaries are assembled into a JSON Feed

## Usage

Add your OpenRouter API key and model to `.env` and then:

```shell-session
$ condense https://www.example.com
```

## Example

```shell-session
$ condense --title "Jay Peak" \
           --prompt-file prompt.md \
           --selector ".SnowReport-content article" \
           https://digital.jaypeakresort.com/conditions/snow-report/snow-report/
```

Summarizing [Jay Peak's ski report](https://digital.jaypeakresort.com/conditions/snow-report/snow-report/) using this prompt:

> Summarize today's ski mountain report. Focus on any new snow yesterday and overnight and anticipated snow today (if any), number of open trails (if not available, open lifts instead), as well as important notices such as expected wind holds, operating delays, or lift closures. If there's an important news update at the top of the report, mention it at the beginning. Ignore information intended for uphill/backcountry/nordic skiers. Ignore weather information unless it's severe. Don't mention carpet lifts, but include them in lift total numbers. Don't provide lift hours unless they're unusual.
>
> Format the information like a push notification, 25 words or fewer. If there are significant wind holds, closures, or similar adverse warnings, prefix the summary with an emoji that reflects the kind and severity. Otherwise no emojis. Ignore any deals and events.
>
> Return only the push notification text itself. Don't provide additional context or formatting.

Outputs [this JSON Feed](https://feeds.jacobbudin.com/jay-peak) with content like:

> ⚠️ 2 lifts loading: Metro, Taxi; Jet, Bonaventure delayed. Fresh coating overnight, 1-2" today; winds may impact lifts.

Now that the summaries are assembled in a JSON Feed, I can add it to my iOS home screen as a [Scriptable](https://scriptable.app) widget using [`jacobbudin/scriptable-json-feed-reader`](https://github.com/jacobbudin/scriptable-json-feed-reader).

## Recommendations

### Selectors

You can provide multiple selectors by comma separating them and use [Cheerio's "beyond standard CSS" syntax](https://cheerio.js.org/docs/basics/selecting/#beyond-standard-css).

### Models

Compare recently-released, inexpensive text models ([sorted by most popular](https://openrouter.ai/models?input_modalities=text&max_output_price=0.5&max_age_days=180&order=top-weekly)) using [OpenRouter's chat feature](https://openrouter.ai/workspaces/default/chat).

To start, try these four:

- Gemma 4 26B A4B (no reasoning)
- Gemma 4 31B (no reasoning)
- DeepSeek V4.1 Flash 1214 (no reasoning)
- Muse Ember 1.1 (minimum reasoning)

## Development

Install dependencies using `pnpm` and then:

```shell-session
$ pnpm dev https://www.example.com
```

Use [Biome](https://biomejs.dev) (`$ pnpm biome check --write`) for formatting and linting.

## Quirks

- **IDs don't match.** The IDs stored in the database are autoincrementing integers. The IDs in the feed are calculated from the feed URL and the content hash.
- **Titles aren't persisted.** Titles are not currently stored in the `title` column. There are two reasons for this: 1) this allows you to change the items' titles' datetime format in your feed without purging the database, and 2) future versions of Condense may allow you to generate the items' titles using AI.
