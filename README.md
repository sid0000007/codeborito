# codeborito

**Learn software engineering from your own code.**

[![Watch the codeborito launch film](docs/media/codeborito-launch-poster.jpg)](docs/media/codeborito-launch-landscape.mp4)

▶ Watch the launch film: [16:9](docs/media/codeborito-launch-landscape.mp4) · [portrait](docs/media/codeborito-launch-portrait.mp4)

```mermaid
flowchart LR
    R["📁 Your code<br/>(git project)"] --> C["⚙️ codeborito<br/>runs on your machine"]
    AI["🤖 Your AI<br/>local or cloud"] <--> C
    C --> B["🌐 Your browser<br/>lessons · diagrams · tutor"]
```

Point codeborito at a project you are building. It reads the code, works out which engineering
stage you are at, and teaches you the concepts you are using, with lessons, diagrams,
simulations and a tutor built from **your** files, not generic examples.

It runs on your machine. Nothing is uploaded, and you choose the AI: a cloud model or a local one.

> Status: preview. Not yet published to npm. See [progress](docs/progress.md).

## How it works

```mermaid
flowchart LR
    A["📁 Your git project"] --> B["🔍 Read & analyse<br/>the code"]
    B --> C["🧭 Detect your stage<br/>(UI, API, data, auth…)"]
    C --> D["📚 Lessons from<br/>your own code"]
    D --> E["🧑‍🏫 Learn in the browser<br/>diagrams · simulations · quiz · tutor"]
    F["🔁 New commit"] -. updates within seconds .-> B
```

## What you get

| Feature         | What it is                                                                 |
| --------------- | -------------------------------------------------------------------------- |
| **Stage**       | Where your project is in 8 stages, with the evidence from your code        |
| **Lessons**     | One per concept your code uses, citing real files and line numbers, + quiz |
| **Diagrams**    | Visuals of how your code fits together                                     |
| **Simulations** | Step-through runs of the ideas behind your code                            |
| **Tutor**       | Ask questions; answers point to your own code                              |
| **Videos**      | Optional narrated lesson videos (add-on)                                   |

The eight stages: foundation → UI → API → data → auth → background jobs → testing → delivery.

## Quick start

```sh
cd your-project
npx codeborito          # coming soon on npm
```

Until it is published, run it from this repository:

```sh
pnpm install
node apps/cli/bin/codeborito.js /path/to/your-project
```

It opens a panel at `http://127.0.0.1:4321`. Run `codeborito doctor` to check your setup.

## Bring your own AI

| You want         | Setting                                                       |
| ---------------- | ------------------------------------------------------------- |
| Local (private)  | `CODEBORITO_AI_PROVIDER=ollama`                               |
| OpenRouter       | `CODEBORITO_AI_PROVIDER=openrouter` + `CODEBORITO_AI_API_KEY` |
| OpenAI           | `CODEBORITO_AI_PROVIDER=openai` + `CODEBORITO_AI_API_KEY`     |
| Any other server | `CODEBORITO_AI_PROVIDER=custom` + `CODEBORITO_AI_BASE_URL`    |

Set it in your shell or the project's `.env`. Without AI you still get the stage detection and
code facts. Lessons and the tutor need a model.

### Run it fully local with Ollama

```bash
brew install ollama                 # or the app from ollama.com
ollama serve                        # start the server (or open the Ollama app)
ollama pull qwen2.5-coder:7b        # writes lessons, diagrams and tutor answers
ollama pull nomic-embed-text        # indexes your code for search

CODEBORITO_AI_PROVIDER=ollama codeborito doctor   # check: Model ok, Embedding ok
CODEBORITO_AI_PROVIDER=ollama codeborito          # run it in your project
```

Models load on first use and unload after about 5 minutes idle. `ollama ps` shows what is
loaded, `ollama stop <model>` frees its memory, and quitting the Ollama app (or Ctrl+C on
`ollama serve`) turns it off.

## Under the hood

```mermaid
flowchart TB
    subgraph CLI["codeborito (one process on your machine)"]
        W["Web panel<br/>Next.js"] --> API["API<br/>Fastify"]
        API --> DB[("Embedded database<br/>PGlite + pgvector")]
        J["Background jobs<br/>sync · analyse · detect · index · lessons"] --> DB
    end
    G["Your git repo"] --> J
    J <--> AI["Your AI"]
```

Data is kept in `<project>/.codeborito/` and excluded from git automatically.

## For contributors

TypeScript monorepo (pnpm + Turborepo): `apps/` (cli, web, api, worker) and `packages/`
(ai-engine, db, diagram-engine, simulation-engine, video, …).

- [Developer guide](docs/development.md): setup, commands, configuration
- [Architecture](docs/architecture.md) · [Plan](docs/development-plan.md) · [Progress](docs/progress.md)
