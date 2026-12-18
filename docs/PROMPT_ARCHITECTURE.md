# ZotExtract Prompt And Extraction Architecture

This document explains how ZotExtract builds extraction prompts, sends them to an
OpenAI-compatible provider, and turns model responses into reviewable Zotero session results.

## Runtime Modules

The release bundle contains `manifest.json`, `chrome.manifest`, `bootstrap.js`, `icon.svg`,
`content/`, and `locale/`. Documentation, scripts, tests, and generated artifacts are not bundled
in the `.xpi`.

The extraction path is split across these runtime files:

| Source | Responsibility |
| --- | --- |
| `bootstrap.js` | Zotero lifecycle and script loading. |
| `content/zotextract.js` | Base ZotExtract object, shared defaults, prompt templates, and preference keys. |
| `content/zotextract-data.js` | Question sets, sessions, local JSON storage, and session edit helpers. |
| `content/zotextract-context.js` | Zotero item metadata, PDF text extraction, line numbering, token budgets, and evidence windows. |
| `content/zotextract-quote-recovery.js` | Verbatim quotation matching and correction of evidence line ranges. |
| `content/zotextract-runner.js` | Session run planning, extraction cell execution, retries, cancellation, and progress state. |
| `content/zotextract-session-ui.js` | Session list, workspace table, result cells, and context summaries. |
| `content/zotextract-evidence-ui.js` | Result actions, PDF evidence opening, table resizing, and question picker interactions. |
| `content/zotextract-provider-runtime.js` | Provider calls, response parsing, structured result construction, and evidence attachment. |
| `content/zotextract-session-export.js` | XLSX, CSV, TSV, JSON, Markdown, and HTML exports without raw PDF full text. |
| `content/prompt-presets.js` | Built-in extraction question sets. |
| `content/provider-settings.js` | Provider defaults and settings normalization. |
| `content/preferences.{js,xhtml}` | Zotero settings pane. |

## Prompt Layers

ZotExtract combines four prompt layers at runtime:

1. **System prompt**: stored in provider settings and sent as the chat `system` message.
2. **Extraction question**: one row in the session table. Built-in questions come from
   `content/prompt-presets.js`; custom questions are stored with the user's question sets.
3. **Evidence collection template**: asks the model to scan line-numbered paper text and return
   cited lines that may answer the question.
4. **Final answer template**: asks the model to answer from Zotero item details plus cited
   line-numbered context.

Prompt templates use placeholders:

- `{{question}}` for the selected extraction question.
- `{{context}}` for Zotero item details plus line-numbered text or evidence.
- `{{windowIndex}}`, `{{windowCount}}`, and `{{windowRange}}` for evidence-window scans.

## Built-In Question Types

Built-in questions are short and designed for comparing rows across papers.

| Type | Output |
| --- | --- |
| `binary` | `Yes`, `No`, or `Unclear`. |
| `list` | Deduplicated names, one per line, or `None`. |
| `semantic` | Short plain text, or `Not reported`. |

The built-in field packs are Overview & Scope, Methods & Data, Results & Evaluation,
Limitations & Critique, and Reproducibility.

## Two-Pass Extraction Flow

```mermaid
sequenceDiagram
    participant Cell as Session cell
    participant Context as zotextract-context.js
    participant Runner as zotextract-runner.js
    participant Provider as zotextract-provider-runtime.js
    participant Model as OpenAI-compatible model
    participant UI as Session table

    Cell->>Context: Build Zotero item details and line-numbered text
    Context->>Context: Plan one or more evidence windows
    loop each evidence window
        Runner->>Provider: Evidence collection prompt
        Provider->>Model: Chat completion request
        Model-->>Provider: Cited context lines
        Provider-->>Runner: Parsed evidence response
    end
    Runner->>Context: Build final answer context
    Runner->>Provider: Final answer prompt
    Provider->>Model: Chat completion request
    Model-->>Provider: Reasoning, context, and answer sections
    Provider-->>Runner: Structured result
    Runner-->>UI: Final answer plus collapsible supporting evidence
```

## Context Handling

For each paper/question cell, ZotExtract builds the largest useful local context it can from:

- Zotero title, abstract, DOI, and other item details.
- Zotero indexed PDF text when available.
- Line IDs such as `L000123`.
- A source map that can point cited lines back to PDF reader locations when Zotero provides enough
  location data.

If full text is available, ZotExtract first scans it for relevant cited lines. Small papers can fit
in one scan window. Larger papers are scanned in overlapping windows. If no full text is available,
or provider limits force a fallback, ZotExtract answers from Zotero item details only and records a
warning on the result.

The full-text character cap defaults to 400,000 characters and is configurable in Settings.

### Source-backed quotation recovery

The evidence pass may quote a complete passage while citing only its first line, or use an
incorrect line number. Before building the answer context, ZotExtract searches the paper's
source text for each sufficiently long quotation (at least 24 characters and four words).
Matching preserves wording and case. It normalizes whitespace, Unicode compatibility forms
(including PDF ligatures), typographic quotation marks and dashes, an optional final period,
and PDF line-wrap hyphen spacing. It does not use fuzzy or semantic similarity.

A unique match replaces the proposed citation with the complete source range. If a quotation
occurs more than once, an existing citation may disambiguate it only when exactly one matching
range overlaps that citation. Otherwise no corrected range is guessed. A quotation without a
line ID can also be recovered when its match is unambiguous.

When a note cannot be matched, valid cited source lines may still be retained, but the note
itself is never forwarded as source evidence. Entries with neither usable citations nor a
recoverable quotation are discarded. Final prompts contain the original source lines, not
model-rewritten quotations. Per-window recovery diagnostics record the original and corrected
ranges. Existing context-budget limits and the full-context fallback after an empty evidence
pass continue to apply.

The section parser and quote recovery share a citation parser. It reads Markdown emphasis,
numbered bullets, and groups such as `(L000012; L000016)` and `L000012/L000016`.
Within a context section, a list item or parenthetical reference can cite six-digit line IDs
after a description. If a response repeats the context heading, ZotExtract uses every context
section. Separate citations such as `L000012 and L000016` select just those two lines.

Citation ranges must have an explicit end line marker (for example, `L12-L15`),
a six-digit end ID (`L000012-000015`), or a word separator (`lines 12 through 15`).
A short number after a dash is note text: `L008251 - 32. Team, D., ...` cites only
`L008251`, not every line between 32 and 8251. Citation parsing does not cross newlines.
When a quotation cannot be verified, the citation is intersected with its original
scan window before source text is collected. Only a verified quotation may recover
a source span outside that window.

## Reasoning and Token Limits

The evidence selector and answer generator use the same model with independent generation settings.
The existing `reasoningEffort` preference controls the answer and defaults to `low` on new profiles.
Saved choices, including explicit Off and provider default, are preserved. `selectorReasoningEffort` defaults to
`none`. Visible explanations in the answer template are independent of these settings.

The generation plan adds an allowance for reasoning to the output target. For answers on OpenAI,
Gemini and OpenRouter, Low, Medium and High each allow 4,096 extra tokens. With the default
2,048 output tokens the combined cap is 6,144. When ZotExtract lacks a context size for a hosted
model, its conservative fallback is 12,288 tokens. A reported or manually set limit takes precedence.

For evidence selection and local models with effort levels, the automatic allowance is 512 tokens
for Minimal, 1,024 for Low, 2,048 for Medium or the provider default, and 4,096 for High.
Ollama models with a boolean switch have no Low effort setting. When enabled, their allowance is
6,144 tokens for answers and 15,360 for scans. At a local context of 16,384 tokens, the generation
ceiling limits each enabled stage to 6,144 tokens total. A custom allowance overrides automatic values.
The effective total respects reported model output limits and leaves at least half the conservative
context window for input. For local models the conservative estimate uses 75% of the configured
context. The evidence window planner uses the selector total. Fitting the recovered lines for the
answer uses the answer total.

The reader receives up to four nonempty original lines on either side of each recovered source span.
The handoff keeps the original identifiers, merges overlapping neighborhoods and reduces the radius
until the request fits. At zero it uses the original evidence and its existing fit procedure.
Reader citations and the evidence highlighted in the PDF remain separate from this expansion.

| Chat endpoint | How ZotExtract requests reasoning |
| --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/guides/reasoning) | Reasoning models use `reasoning_effort` and a shared `max_completion_tokens`. Where off is unavailable, the preview shows the requested replacement effort. |
| [Ollama](https://docs.ollama.com/api/openai-compatibility) and [LM Studio](https://lmstudio.ai/docs/developer/rest/list) | Use the OpenAI-compatible effort setting and shared `max_tokens`. When reported, model capabilities distinguish a simple switch from named effort levels. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | Request the thinking flag in the chat template, effort and, when enabled, `reasoning_budget_tokens` on recent servers. |
| [vLLM](https://docs.vllm.ai/en/latest/features/reasoning_outputs/) | Use the provider name **vLLM**. Set an explicit extra allowance to send `thinking_token_budget`. This requires a compatible reasoning parser and template. |
| [Gemini](https://ai.google.dev/gemini-api/docs/openai) | Use the Google thinking configuration on the OpenAI-compatible endpoint. Gemini 2.5 accepts a numeric budget. Gemini 3 and 4 require reasoning and use levels. |
| [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) | Use the nested reasoning object. A custom extra allowance requests a numeric budget in place of effort. Routing and model support determine how it is applied. |
| Jan and other compatible endpoints | Default to standard `max_tokens`. Choosing a specific effort opts into `reasoning_effort`. The server controls whether thinking runs when the endpoint has no known off switch. |

A shared cap cannot guarantee a particular number of visible tokens. If reasoning consumes the
response allowance, reduce the effort or increase the allowance. Choose **Provider default** to omit
reasoning parameters on servers that reject them.

## Provider Calls

Provider settings are loaded from Zotero preferences through `content/provider-settings.js`.
The provider runtime sends OpenAI-compatible chat-completion requests and supports local or hosted
endpoints. It also parses:

- the default `## reasoning`, `## context`, and `## answer` sections;
- structured JSON answer shapes kept for compatibility;
- cited line ranges returned by the evidence collection pass.

API keys are stored separately from serialized provider JSON.

## Result Data

Each completed result stores:

- the final answer;
- visible reasoning when returned by the model;
- short cited evidence lines;
- warnings;
- source and context details needed for review;
- validation information for parsed structured responses.

The session table shows the final answer first and keeps supporting evidence collapsed by default.
PDF evidence buttons appear only when a saved PDF location is available.

## Exports

Session exports include completed and reviewable results, paper details, question details, answers,
reasoning, short cited evidence, warnings, and extra parsed fields. They do not include raw PDF
full text.
