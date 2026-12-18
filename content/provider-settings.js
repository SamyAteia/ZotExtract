var ZotExtractProviderSettings = {
    prefs: {
        provider: 'extensions.zotextract.provider',
        apiKey: 'extensions.zotextract.apiKey',
        model: 'extensions.zotextract.model'
    },
    defaultMaxTextCharacters: 400000,
    defaultReasoningEffort: 'low',
    defaultSelectorReasoningEffort: 'none',
    defaultSelectorOutputTokens: 1024,
    defaultAnswerOutputTokens: 2048,
    defaultHostedContextTokens: 12288,
    defaultOpenAIModel: 'gpt-5.4-nano',
    defaultSystemPrompt: 'You are a helpful research assistant. Return exactly the format requested by the user. Do not write a Thinking Process, analysis, plan, self-correction, tool call, hidden chain-of-thought, or extra prose outside the requested format.',
    defaultWholePromptTemplate: [
        'Extraction question:',
        '{{question}}',
        '',
        'Line-numbered answer context:',
        '{{context}}',
        '',
        'Answer using only the provided metadata and line-numbered context. Do not use unstated facts from prior knowledge or raw paper text that is not shown here.',
        'Return exactly these three sections in this order. Do not use JSON, Markdown fences, tool calls, or extra text.',
        'The section markers must be exactly "## reasoning", "## context", and "## answer" at the start of a line.',
        '',
        '## reasoning',
        'One short visible justification grounded in the cited evidence. Do not include a Thinking Process, analysis, plan, or self-correction.',
        '',
        '## context',
        'Up to 5 evidence bullets. Each bullet must start with a cited line ID or range from the provided evidence context, for example: L000123-L000128 - Evidence used.',
        '',
        '## answer',
        'Only the requested extraction. Mark missing evidence explicitly instead of guessing.'
    ].join('\n'),
    defaultChunkPromptTemplate: [
        'First pass: select candidate source lines that could help answer the extraction question.',
        'Do not answer the question yet. Prefer recall over precision: if a line might support the answer, include it.',
        'For broad overview questions about contribution, objective, scope, tasks, methods, or results, title, abstract, and introduction lines are usually relevant.',
        'Return exactly one section. Do not use JSON, Markdown fences, tool calls, or extra text.',
        'Use this format:',
        '## context',
        'L000123-L000128 - Why this evidence matters.',
        'Use at most 5 evidence bullets for this window.',
        'Cite line IDs or line ranges exactly as shown.',
        'Return "No relevant evidence." only when no line in this window could plausibly help answer the question.',
        'If no line is relevant, return:',
        '## context',
        'No relevant evidence.',
        '',
        'Extraction question:',
        '{{question}}',
        '',
        'Window {{windowIndex}}/{{windowCount}} ({{windowRange}}):',
        '{{context}}'
    ].join('\n'),

    defaults() {
        const provider = {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1'
        };
        return {
            ...provider,
            model: this.normalizeModelForProvider(provider, this.getPref(this.prefs.model)),
            apiKey: this.getPref(this.prefs.apiKey) || '',
            timeoutSeconds: 120,
            contextWindowTokens: 0,
            maxContextWindowTokens: 0,
            contextWindowSource: '',
            concurrentRequests: 4,
            maxTextCharacters: this.defaultMaxTextCharacters,
            ...this.generationSettings(),
            systemPrompt: this.defaultSystemPrompt,
            wholePromptTemplate: this.defaultWholePromptTemplate,
            chunkPromptTemplate: this.defaultChunkPromptTemplate
        };
    },

    load() {
        let provider = null;
        try {
            const stored = this.getPref(this.prefs.provider);
            if (stored) provider = JSON.parse(stored);
        } catch (e) {
            this.logError(e);
        }

        if (!provider) return this.defaults();

        const dedicatedApiKey = this.getPref(this.prefs.apiKey) || '';
        const embeddedApiKey = provider.apiKey || '';
        provider.apiKey = dedicatedApiKey || embeddedApiKey;
        provider.model = this.normalizeModelForProvider(provider, provider.model || this.getPref(this.prefs.model));
        provider.timeoutSeconds = this.normalizeTimeoutSeconds(provider);
        provider.contextWindowTokens = this.normalizeContextWindowTokens(provider.contextWindowTokens);
        provider.maxContextWindowTokens = this.normalizeContextWindowTokens(provider.maxContextWindowTokens);
        provider.contextWindowSource = provider.contextWindowSource || '';
        // Refresh only the old automatic estimate. Keep manual and reported limits intact.
        if (provider.contextWindowSource === 'Conservative provider fallback'
            && provider.contextWindowTokens === 12000 && provider.maxContextWindowTokens <= 12000
            && this.isHostedProvider(provider)) {
            provider.contextWindowTokens = this.defaultHostedContextTokens;
            provider.maxContextWindowTokens = this.defaultHostedContextTokens;
        }
        provider.concurrentRequests = this.normalizeConcurrentRequests(provider.concurrentRequests);
        provider.maxTextCharacters = this.normalizeMaxTextCharacters(provider.maxTextCharacters);
        Object.assign(provider, this.generationSettings(provider));
        provider.systemPrompt = this.normalizeSystemPrompt(provider.systemPrompt);
        provider.wholePromptTemplate = this.normalizeWholePromptTemplate(provider.wholePromptTemplate);
        provider.chunkPromptTemplate = this.normalizeChunkPromptTemplate(provider.chunkPromptTemplate);
        delete provider.fileEndpoint;
        if (embeddedApiKey) this.save(provider);
        return provider;
    },

    save(provider) {
        const normalized = {
            ...provider,
            model: this.normalizeModelForProvider(provider, provider?.model),
            timeoutSeconds: this.normalizeTimeoutSeconds(provider),
            contextWindowTokens: this.normalizeContextWindowTokens(provider?.contextWindowTokens),
            maxContextWindowTokens: this.normalizeContextWindowTokens(provider?.maxContextWindowTokens),
            contextWindowSource: provider?.contextWindowSource || '',
            concurrentRequests: this.normalizeConcurrentRequests(provider?.concurrentRequests),
            maxTextCharacters: this.normalizeMaxTextCharacters(provider?.maxTextCharacters),
            ...this.generationSettings(provider),
            systemPrompt: this.normalizeSystemPrompt(provider?.systemPrompt),
            wholePromptTemplate: this.normalizeWholePromptTemplate(provider?.wholePromptTemplate),
            chunkPromptTemplate: this.normalizeChunkPromptTemplate(provider?.chunkPromptTemplate)
        };
        delete normalized.fileEndpoint;
        const providerWithoutSecret = { ...normalized };
        delete providerWithoutSecret.apiKey;
        this.setPref(this.prefs.provider, JSON.stringify(providerWithoutSecret));
        if (Object.prototype.hasOwnProperty.call(provider, 'apiKey')) {
            this.setPref(this.prefs.apiKey, provider.apiKey || '');
        }
        if (normalized.model) this.setPref(this.prefs.model, normalized.model);
        return normalized;
    },

    inferProviderId(provider) {
        const name = String(provider?.name || '').trim().toLowerCase();
        const baseUrl = String(provider?.baseUrl || '').trim().toLowerCase();
        const combined = `${name} ${baseUrl}`;
        if (baseUrl.includes('openrouter.ai')) return 'openrouter';
        if (baseUrl.includes('generativelanguage.googleapis.com')) return 'google';
        if (baseUrl.includes('api.openai.com')) return 'openai';
        if (/\bvllm\b/.test(name)) return 'vllm';
        if (this.isLocalProvider(provider)) {
            if (combined.includes('lm studio') || /:123[4-6]\b/.test(combined)) return 'lm-studio';
            if (combined.includes('ollama') || combined.includes(':11434')) return 'ollama';
            if (combined.includes('llama.cpp') || combined.includes(':8080')) return 'llama-cpp';
            if (combined.includes('jan') || combined.includes(':1337')) return 'jan';
            return 'openai-compatible-local';
        }
        if (name === 'openrouter') return 'openrouter';
        if (name === 'ollama') return 'ollama';
        if (name === 'lm studio') return 'lm-studio';
        if (name === 'llama.cpp') return 'llama-cpp';
        if (name === 'jan') return 'jan';
        if (name.includes('google') || name.includes('gemini')) return 'google';
        if (name === 'openai') return 'openai';
        return '';
    },

    isHostedProvider(provider, id = this.inferProviderId(provider)) {
        return !this.isLocalProvider(provider) && ['openai', 'google', 'openrouter'].includes(id);
    },

    isLocalProvider(provider) {
        return /localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal/i.test(String(provider?.baseUrl || ''));
    },

    defaultModelForProvider(provider) {
        const id = this.inferProviderId(provider);
        if (id === 'google') return 'gemini-3.5-flash';
        if (id === 'openrouter') return `openai/${this.defaultOpenAIModel}`;
        if (id && id !== 'openai') return '';
        return this.defaultOpenAIModel;
    },

    bundledDefaultModels() {
        return [this.defaultOpenAIModel];
    },

    isBundledDefaultModel(model) {
        const normalized = String(model || '').trim().toLowerCase();
        return this.bundledDefaultModels().includes(normalized);
    },

    normalizeModelForProvider(provider, model) {
        const raw = String(model || '').trim();
        const id = this.inferProviderId(provider);
        if (id && id !== 'openai' && id !== 'openrouter' && id !== 'google') return raw;
        if (!raw) return this.defaultModelForProvider(provider);
        return raw;
    },

    modelOptionsForProvider(provider) {
        const id = this.inferProviderId(provider);
        if (id === 'google') return ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-2.5-pro'];
        if (id === 'openrouter') {
            return [
                `openai/${this.defaultOpenAIModel}`,
                'openai/gpt-5.4-mini',
                'google/gemini-3.5-flash',
                'google/gemini-2.5-flash'
            ];
        }
        if (id && id !== 'openai') return [];
        return [this.defaultOpenAIModel, 'gpt-5.4-mini', 'gpt-5.5', 'gpt-6.2-sol'];
    },

    canonicalModelId(model) {
        return String(model || '')
            .trim()
            .replace(/^models\//i, '')
            .toLowerCase();
    },

    knownContextForModel(model) {
        const id = this.canonicalModelId(model);
        if (!id) return null;
        const aliases = Array.from(new Set([
            id,
            id.replace(/^(openai|google)\//, '')
        ]));
        const exact = new Map([
            ['gpt-6.2-sol', { contextWindowTokens: 1050000, maxInputTokens: 922000, maxOutputTokens: 128000, contextWindowSource: 'Known OpenAI model context' }],
            ['gemini-3.8-flash', { contextWindowTokens: 1048576, maxOutputTokens: 65536, contextWindowSource: 'Known Gemini OpenAI-compatible model context' }],
            ['gpt-5.5', { contextWindowTokens: 1000000, maxOutputTokens: 128000, contextWindowSource: 'Known OpenAI model context' }],
            ['gpt-5.4', { contextWindowTokens: 1000000, maxOutputTokens: 128000, contextWindowSource: 'Known OpenAI model context' }],
            ['gpt-5.4-mini', { contextWindowTokens: 400000, maxOutputTokens: 128000, contextWindowSource: 'Known OpenAI model context' }],
            ['gpt-5.4-nano', { contextWindowTokens: 400000, maxOutputTokens: 128000, contextWindowSource: 'Known OpenAI model context' }],
            ['gpt-4.1', { contextWindowTokens: 1000000, maxOutputTokens: 32768, contextWindowSource: 'Known OpenAI-compatible model context' }],
            ['gpt-4.1-mini', { contextWindowTokens: 1000000, maxOutputTokens: 32768, contextWindowSource: 'Known OpenAI-compatible model context' }],
            ['gpt-4.1-nano', { contextWindowTokens: 1000000, maxOutputTokens: 32768, contextWindowSource: 'Known OpenAI-compatible model context' }],
            ['gpt-4o', { contextWindowTokens: 128000, maxOutputTokens: 16384, contextWindowSource: 'Known OpenAI-compatible model context' }],
            ['gpt-4o-mini', { contextWindowTokens: 128000, maxOutputTokens: 16384, contextWindowSource: 'Known OpenAI-compatible model context' }],
            ['gemini-3.5-flash', { contextWindowTokens: 1048576, maxOutputTokens: 65536, contextWindowSource: 'Known Gemini OpenAI-compatible model context' }],
            ['gemini-2.5-flash', { contextWindowTokens: 1048576, maxOutputTokens: 65536, contextWindowSource: 'Known Gemini OpenAI-compatible model context' }],
            ['gemini-2.5-pro', { contextWindowTokens: 1048576, maxOutputTokens: 65536, contextWindowSource: 'Known Gemini OpenAI-compatible model context' }],
            ['gemini-2.5-flash-lite', { contextWindowTokens: 1048576, maxOutputTokens: 65536, contextWindowSource: 'Known Gemini OpenAI-compatible model context' }]
        ]);
        for (const alias of aliases) {
            const found = exact.get(alias);
            if (found) return {
                ...found,
                maxContextWindowTokens: found.contextWindowTokens
            };
        }
        return null;
    },

    normalizeTimeoutSeconds(provider) {
        const raw = Number(provider?.timeoutSeconds || provider?.timeoutMs / 1000);
        return Math.max(5, Math.min(600, Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 120));
    },

    normalizeContextWindowTokens(value) {
        const raw = Number(value);
        if (!Number.isFinite(raw) || raw <= 0) return 0;
        return Math.max(512, Math.min(10_000_000, Math.round(raw)));
    },

    normalizeConcurrentRequests(value) {
        const raw = Number(value);
        if (!Number.isFinite(raw) || raw <= 0) return 4;
        return Math.max(1, Math.min(16, Math.round(raw)));
    },

    normalizeMaxTextCharacters(value) {
        const raw = Number(value);
        if (!Number.isFinite(raw) || raw <= 0) return this.defaultMaxTextCharacters;
        return Math.max(10000, Math.min(2000000, Math.round(raw)));
    },

    normalizeReasoningEffort(value) {
        const normalized = String(value || '').trim().toLowerCase();
        const supported = new Set(['none', 'minimal', 'low', 'medium', 'high']);
        return supported.has(normalized) ? normalized : '';
    },

    normalizeTokenLimit(value, fallback = 0) {
        const n = Math.round(Number(value));
        return Number.isFinite(n) && n > 0 ? Math.min(n, 131072) : fallback;
    },

    generationSettings(provider = {}) {
        // The original reasoning preference belongs to the answer stage on upgrade.
        const effort = (key, fallback) => Object.prototype.hasOwnProperty.call(provider, key)
            ? this.normalizeReasoningEffort(provider[key])
            : fallback;
        const legacy = this.normalizeTokenLimit(provider.maxCompletionTokens || provider.maxTokens);
        return {
            reasoningEffort: effort('reasoningEffort', this.defaultReasoningEffort),
            selectorReasoningEffort: effort('selectorReasoningEffort', this.defaultSelectorReasoningEffort),
            selectorOutputTokens: this.normalizeTokenLimit(provider.selectorOutputTokens,
                legacy ? Math.min(legacy, this.defaultSelectorOutputTokens) : this.defaultSelectorOutputTokens),
            answerOutputTokens: this.normalizeTokenLimit(provider.answerOutputTokens, legacy || this.defaultAnswerOutputTokens),
            selectorReasoningTokens: this.normalizeTokenLimit(provider.selectorReasoningTokens),
            answerReasoningTokens: this.normalizeTokenLimit(provider.answerReasoningTokens)
        };
    },

    reasoningOptions(values) {
        if (!Array.isArray(values)) return [];
        return values.map(v => v === false || v === 'off' ? 'none' : v === true ? 'on' : v)
            .filter(v => ['none', 'on', 'minimal', 'low', 'medium', 'high'].includes(v));
    },

    lmStudioReasoningOptions(model, modelId) {
        const ids = [model.id, model.key, model.display_name, ...(model.loaded_instances || []).map(x => x.id)];
        return ids.includes(modelId) ? this.reasoningOptions(model.capabilities?.reasoning?.allowed_options) : [];
    },

    isOpenAIReasoner(model) {
        return /^(gpt-[56](?:[.\-]|$)|o[134](?:-|$))/.test(this.canonicalModelId(model).replace(/^openai\//, ''));
    },

    reasoningPolicy(provider, requested) {
        const id = this.inferProviderId(provider);
        const model = this.canonicalModelId(provider.model || this.defaultModelForProvider(provider)).replace(/^(openai|google)\//, '');
        const openAIReasoner = this.isOpenAIReasoner(model);
        const minimum = ['none', 'minimal'].includes(requested);
        let effort = requested;
        let numeric = '';
        let control = 'effort';
        if (id === 'openai' && !openAIReasoner) return { control: 'unavailable', effort: '', numeric };
        if (id === 'openai' || (id === 'openrouter' && openAIReasoner)) {
            if (/^(gpt-6|o[134])\b/.test(model) && minimum) effort = 'low';
            if (/^gpt-5(?:$|-(mini|nano|\d{4})\b)/.test(model) && requested === 'none') effort = 'minimal';
            if (/^gpt-5\./.test(model) && requested === 'minimal') effort = 'low';
            if (/^gpt-5(?:\.2)?-pro\b/.test(model) && requested) effort = 'high';
            if (/^gpt-5\.\d+-pro\b/.test(model) && minimum && effort !== 'high') effort = 'medium';
        } else if (id === 'google' || (id === 'openrouter' && /^gemini-/.test(model))) {
            if (/^gemini-2\.5-/.test(model)) {
                if (/^gemini-2\.5-pro/.test(model) && requested === 'none') effort = 'minimal';
                numeric = 'gemini';
            } else if (/^gemini-[34][.-]/.test(model)) {
                const supportsMinimal = /^gemini-3(?:\.[156])?-flash/.test(model);
                if (minimum) effort = supportsMinimal ? 'minimal' : 'low';
                if (/^gemini-3-pro/.test(model) && effort === 'medium') effort = 'low';
            } else if (id === 'google') {
                return { control: 'unavailable', effort: '', numeric };
            }
        } else if (id === 'lm-studio' || id === 'ollama') {
            let allowed = this.reasoningOptions(provider.reasoningOptions);
            // Some Ollama packages support a switch but omit thinking.values.
            if (id === 'ollama' && !allowed.length) {
                if (/^(?:liquidai\/)?lfm2\.5-2\.6b(?::|$)/.test(model)) allowed = ['on'];
                if (/^(?:(?:openbmb\/)?minicpm5-2b|granite4\.2|gemma4)(?::|$)/.test(model)) allowed = ['none', 'on'];
            }
            if (allowed.length === 1 && allowed[0] === 'none') return { control: 'unavailable', effort: '', numeric };
            if (effort && allowed.length && !allowed.includes(effort)) {
                if (allowed.includes('on')) {
                    control = 'toggle';
                    effort = 'on';
                } else {
                    effort = ['minimal', 'low', 'medium', 'high'].find(v => allowed.includes(v)) || '';
                }
            } else if (minimum && /gpt-oss/.test(model) && !allowed.length) {
                effort = 'low';
            } else if (effort === 'minimal' && id === 'lm-studio') {
                effort = 'low';
            }
        } else if (id === 'llama-cpp' || id === 'vllm') {
            numeric = id;
        } else if (id !== 'openrouter' && (!requested || requested === 'none')) {
            return { control: 'default', effort: '', numeric };
        }
        if (id === 'openrouter') numeric = 'openrouter';
        return { control, effort, numeric };
    },

    // One plan drives the preferences preview, input window sizing and the actual request.
    generationPlan(provider, stage = provider.generationStage || 'answer') {
        const settings = this.generationSettings(provider);
        const selector = stage === 'selector';
        const requested = selector ? settings.selectorReasoningEffort : settings.reasoningEffort;
        const { effort, control, numeric } = this.reasoningPolicy(provider, requested);
        const output = selector ? settings.selectorOutputTokens : settings.answerOutputTokens;
        const custom = selector ? settings.selectorReasoningTokens : settings.answerReasoningTokens;
        const automatic = { minimal: 512, low: 1024, medium: 2048, high: 4096, on: 2048 };
        const enabled = effort !== 'none' && control !== 'unavailable' && control !== 'default';
        const id = this.inferProviderId(provider);
        let allowance = automatic[effort === 'on' ? requested : effort] || 2048;
        if (control === 'toggle' && id === 'ollama') {
            allowance = selector ? 15360 : 6144;
        } else if (!selector && this.isHostedProvider(provider, id) && ['low', 'medium', 'high'].includes(effort)) {
            // Hosted readers share a 6,144-token default cap across effort levels.
            allowance = 4096;
        }
        const extra = enabled ? custom || allowance : 0;
        const model = this.canonicalModelId(provider.model);
        const known = ['openai', 'google'].includes(id) && this.knownContextForModel(model);
        const declared = Number(provider.maxOutputTokens || known?.maxOutputTokens || 0);
        const context = Number(provider.contextWindowTokens || 0);
        // Keep room for document input even on a small loaded context.
        const ceiling = Math.min(declared > 0 ? declared : Infinity,
            context > 0 ? Math.floor(context * (this.isLocalProvider(provider) ? 0.375 : 0.5)) : Infinity);
        const total = Math.max(1, Math.min(output + extra, ceiling));
        const room = Math.max(0, total - output);
        let budget = 0;
        const params = {};
        if (effort && numeric === 'gemini') {
            const min = model.includes('-pro') ? 128 : model.includes('flash-lite') ? 512 : 1;
            const max = model.includes('-pro') ? 32768 : 24576;
            budget = Math.min(room, max);
            if (!enabled || budget >= min) {
                params.extra_body = { google: { thinking_config: { thinking_budget: budget } } };
            } else {
                budget = 0;
                params.reasoning_effort = 'low';
            }
        } else if (effort && id === 'google') {
            params.extra_body = { google: { thinking_config: { thinking_level: effort } } };
        } else if (effort && id === 'openrouter') {
            if (enabled && custom && room > 0) {
                budget = room;
                params.reasoning = { max_tokens: budget };
            } else {
                params.reasoning = enabled ? { effort } : { enabled: false };
            }
        } else if (effort) {
            params.reasoning_effort = effort === 'on' ? 'medium' : effort;
            if (numeric === 'llama-cpp' || numeric === 'vllm') {
                params.chat_template_kwargs = { enable_thinking: enabled };
                if (room && (numeric === 'llama-cpp' || custom)) {
                    budget = room;
                    params[numeric === 'llama-cpp' ? 'reasoning_budget_tokens' : 'thinking_token_budget'] = budget;
                }
            }
        }
        return { stage, requested, effort, control, output, extra, total, budget, params, maxInput: known?.maxInputTokens || 0 };
    },

    normalizeSystemPrompt(value) {
        const text = String(value || '').trim();
        if (!text) return this.defaultSystemPrompt;
        const isPlainDefault = /^You are a helpful research assistant\.?$/i.test(text);
        const isJsonDefault = /Return exactly one valid JSON object with concise, evidence-grounded extraction data/i.test(text)
            && /Do not expose hidden chain-of-thought/i.test(text);
        return (isPlainDefault || isJsonDefault) ? this.defaultSystemPrompt : text;
    },

    normalizeWholePromptTemplate(value) {
        const text = String(value || '').trim();
        if (!text) return this.defaultWholePromptTemplate;
        const isOldDefault = /Answer the extraction question using only the paper context/i.test(text)
            && /Cite line IDs such as L000123/i.test(text)
            && !/"relevant_context"/.test(text);
        const isVerboseDefault = /Example return format/i.test(text)
            && /"relevant_context"/.test(text)
            && /"items"/.test(text);
        const isLooseJsonDefault = /Return JSON only\. Do not wrap it in Markdown/i.test(text)
            && /Use top-level fields "reasoning", "relevant_context", and "answer"/i.test(text)
            && /"answer" must contain the requested extraction/i.test(text);
        const isStrictJsonDefault = /Return one valid JSON object only/i.test(text)
            && /Do not write labels such as "reasoning:"/i.test(text)
            && /Use top-level fields "reasoning", "relevant_context", and "answer"/i.test(text)
            && /"answer" must contain the requested extraction/i.test(text);
        const isPreviousSectionedDefault = /Paper context:/i.test(text)
            && /Return exactly these three sections in this order/i.test(text)
            && /Up to 5 evidence bullets/i.test(text)
            && !/Evidence-grounded answer context/i.test(text);
        const isCollectedEvidenceDefault = /Evidence-grounded answer context:/i.test(text)
            && /Answer using only the provided metadata and collected line-numbered evidence context/i.test(text)
            && /The section markers must be exactly/i.test(text);
        return (isOldDefault || isVerboseDefault || isLooseJsonDefault || isStrictJsonDefault || isPreviousSectionedDefault || isCollectedEvidenceDefault) ? this.defaultWholePromptTemplate : text;
    },

    normalizeChunkPromptTemplate(value) {
        const text = String(value || '').trim();
        if (!text) return this.defaultChunkPromptTemplate;
        const isOldDefault = /Return only concise evidence/i.test(text)
            && /No relevant evidence/i.test(text)
            && !/"relevant_context"/.test(text);
        const isJsonDefault = /Return one valid JSON object only/i.test(text)
            && /"relevant_context"/.test(text)
            && /Use at most 5 evidence/i.test(text);
        const isPreviousSectionedDefault = /Scan this line-numbered paper window for evidence/i.test(text)
            && /Return exactly one section/i.test(text)
            && !/First pass:/i.test(text);
        const isRestrictiveEvidenceDefault = /First pass: scan this line-numbered paper context window for evidence relevant to the extraction question/i.test(text)
            && /If this window contains no relevant evidence, return/i.test(text);
        return (isOldDefault || isJsonDefault || isPreviousSectionedDefault || isRestrictiveEvidenceDefault) ? this.defaultChunkPromptTemplate : text;
    },

    getPref(key) {
        return Zotero.Prefs.get(key, true);
    },

    setPref(key, value) {
        Zotero.Prefs.set(key, value, true);
    },

    logError(error) {
        if (typeof Zotero !== 'undefined' && Zotero.logError) Zotero.logError(error);
    }
};
