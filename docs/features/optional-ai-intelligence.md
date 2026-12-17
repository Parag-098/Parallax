# Feature: Optional local AI intelligence

**Status** — Partial. A local Ollama provider supports consented session, regression, recovery-plan and risk explanations, plus reviewed natural-language search terms. Project knowledge and architecture explanations use bounded aggregate observations.

## Workflow

Set the machine-scoped `parallax.localAiModel` to an installed local GGUF model and optionally set `parallax.localAiPort` (default 11434). Select a recorded session and run **Parallax: Explain Development Session with Local AI**. The command displays the destination, model and exact observations before asking for confirmation. It sends aggregate event counts and verification statuses only. Source text, paths, commands, notes and session/run identifiers stay out of the request. The result is displayed in an untitled plaintext editor with host-generated evidence references.

The regression view, risk review and selective recovery preview offer explanations of aggregate evidence. Each request has its own preview and confirmation. Recovery requires a separate explicit confirmation after an explanation.

**Parallax: Search History with Local AI** sends the question shown in the confirmation to the local model. The model proposes up to six literal terms. The user reviews and can edit them before the deterministic historical-content search runs. Results link to verified historical versions. An unavailable model leaves the ordinary search command available.

## Boundaries and failure behavior

The provider connects directly to IPv4 loopback on the configured port. It does not follow redirects or use a proxy. Remote VS Code extension hosts are refused. The service must identify the model as local GGUF and must not report a remote model or host. Model names containing `cloud` are rejected. The local service remains a separate process that the user must trust. Parallax cannot establish its network behavior or retention practices. No model is downloaded or configured by the extension.

Requests are bounded to 60 seconds per operation and 128 KiB per response, with cancellation checks. Evidence and output reject likely secrets and unsafe control characters. Model text is untrusted and may be inaccurate. Citation IDs must refer to the supplied observations. No response can invoke commands, write files, change history or initiate recovery. An unavailable service, invalid response or cancellation leaves all deterministic workflows usable.

The adapter follows the [Ollama generate API](https://docs.ollama.com/api/generate). The extension makes no AI requests during recording or activation. External providers are not implemented.

## Verification

Local HTTP fixture tests cover the request contract, local-model check, response bounds, invalid citations, credential screening, cancellation and remote-host refusal. A real SmolLM2-1.7B model passed search and two explanation fixtures through a loopback llama.cpp adapter. Official Ollama and interactive consent still require verification. See [environment validation](../environment-validation.md).

## Project and architecture summaries

The optional local AI action can explain bounded project knowledge category counts and historical syntax dependency graph counts. The preview shows the exact aggregate observations and requires consent. Paths, source text, commands and workspace identifiers are omitted. Results remain advisory.
