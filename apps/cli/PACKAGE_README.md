# codeborito

Learn engineering from your own codebase, on your machine. codeborito reads the git repository
you run it in, works out which engineering phase the project is in, and teaches the concepts
behind it with lessons, diagrams, simulations and a tutor grounded in your own code.

Nothing is uploaded to codeborito and it needs no GitHub access. The AI is yours: a local model
(Ollama, LM Studio) or any OpenAI-compatible provider (OpenRouter, OpenAI, …).

```sh
npx codeborito            # in your project
# or
npm install -D codeborito && npx codeborito
```

It prints a one-time sign-in link and opens the panel on http://127.0.0.1:4321. New commits on
the checked-out branch show up within seconds. Data lives in `.codeborito/` in your project (kept
out of git automatically).

## Choose your AI

Set these in your shell or the project's `.env` / `.env.local` (codeborito reads only
`CODEBORITO_*`, `OPENROUTER_*` and `LLM_*` keys there):

| You want                     | Settings                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| Local model, code stays here | `CODEBORITO_AI_PROVIDER=ollama`, then `ollama pull qwen2.5-coder:7b` and `ollama pull nomic-embed-text` |
| OpenRouter                   | `CODEBORITO_AI_PROVIDER=openrouter`, `CODEBORITO_AI_API_KEY=…`                                          |
| OpenAI                       | `CODEBORITO_AI_PROVIDER=openai`, `CODEBORITO_AI_API_KEY=…`                                              |
| LM Studio / other server     | `CODEBORITO_AI_PROVIDER=lmstudio` or `custom`, `CODEBORITO_AI_BASE_URL`, `CODEBORITO_AI_MODEL`          |

`codeborito doctor` checks the setup. Without AI you still get the phase and code facts.

## Lesson videos (optional)

```sh
npm install -D kokoro-js @resvg/resvg-js ffmpeg-static
```

Narrated videos are rendered on your machine (the voice model downloads once, about 90 MB).

Requires Node.js 22.12 or newer and git.
