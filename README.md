# Relay

**A local AI task workspace built with React, TypeScript, Node.js and SQLite.**

![Relay desktop dashboard with fictional sample data](./docs/overview.png)

[中文使用指南](./GUIDE.zh-CN.md)

Relay is a single-user workspace for running text tasks on your computer. Paste meeting notes, schedule a checklist, and review the input before the task runs. The browser shows each step as the server records it. You can close the tab and come back to the result.

Three tools work offline without an API key. **Summarizer** selects sentences from the source, **Keywords** counts recurring terms, and **Action items** extracts a checklist. For generative responses or a custom prompt, select the AI engine on an individual task.

**AI workflow** lets a language model choose up to three built-in tools. The server validates the plan, runs each tool locally, and sends the input and findings to the model to compose a final answer. The task log shows the exact sequence. This mode can make two model requests per attempt. A custom prompt uses just one.

## Run locally

Use Node.js 24 or newer. For the prebuilt Windows package, extract the entire folder and open **Start Relay.cmd**. If the launcher cannot find a compatible runtime, install [Node.js](https://nodejs.org/) and try again. To run from source, use npm in the project directory.

```sh
npm ci
npm run dev
```

Open [127.0.0.1:4317](http://127.0.0.1:4317/). For a production build, run `npm run build` followed by `npm start`. Keep the server running for scheduled tasks. Stop it with Ctrl+C or go to **Settings** and choose **Stop server**.

The first launch includes fictional tasks so you can explore the workflow. Clear untouched examples in **Settings** or set `RELAY_DEMO=0` before the first launch.

## Try an approval and a retry

1. Create a task called **Release handoff**. Choose the local engine and **Action items**. Require approval and paste the notes below.

   ```text
   [x] Update the changelog
   [ ] Verify the installer on Windows
   [ ] Send release notes to the support team
   ```

2. Open **Approvals**. Cancel the task before it runs, then retry it from **All tasks**. The second attempt should show **Needs approval**.
3. Approve it. Open the result and check that only the two unfinished items appear. The log retains both attempts.
4. To check persistence, schedule another local task a few minutes ahead. Stop the server and restart it after that time. Relay picks up the overdue task on startup.

## Connect a model

Copy `.env.example` to `.env`, set `OPENAI_API_KEY` on the server, and restart Relay. For a different Chat Completions provider, set `OPENAI_BASE_URL` and `OPENAI_MODEL` together. The runner appends `/chat/completions` to the base URL. Use HTTPS for remote endpoints. HTTP also works on loopback.

AI tasks send their input to the configured provider when execution starts. A provider may charge for a request even if you cancel it. Relay handles text only. Model output cannot run shell commands or operate a browser.

| Setting | Default | Purpose |
| --- | --- | --- |
| `RELAY_PORT` | `4317` | Local HTTP port |
| `RELAY_DB` | `./data/relay.sqlite` | SQLite file for tasks, logs, and results |
| `RELAY_DEMO` | `1` | Set to `0` before creating a database to skip examples |
| `RELAY_CONCURRENCY` | `2` | Simultaneous runs, from 1 to 8 |
| `RELAY_TIMEOUT_MS` | `60000` | Maximum silence between model updates, in milliseconds |

Keep `.env` and the data directory private. Task content is stored as plain text in SQLite. Relay assumes a trusted local user and has no account system. Keep it on loopback and run a single server per database.

## How execution works

The React client and Node.js service share [TypeScript task types](./shared/types.ts). The [HTTP API](./server/api.ts) validates incoming tasks and passes them to the [SQLite queue](./server/queue.ts), which dispatches work to the [text runners](./server/runner.ts). Server-sent events tell the browser when to refresh.

```text
[scheduled] -> [pending approval] -> queued -> running -> completed
                                                     -> failed
```

- Scheduling and approval are optional. A scheduled task reaches its approval gate when due. The queue admits ready tasks in order, up to the concurrency limit.
- Each attempt has its own abort signal. Cancelling a task prevents a late result from overwriting a newer attempt.
- A state transition and its log entry share one SQLite snapshot. On restart, Relay marks interrupted runs as failed. The user decides whether to repeat a potentially billable request.
- Failed or cancelled tasks can be retried. A retry clears the original schedule, preserves the log, and applies the same approval policy.

The browser fetches the full workspace on refresh. This keeps recovery from a dropped connection simple. For this local workload, Relay caps the workspace at 400 tasks and each input at 24,000 characters.

## Model workflow boundaries

- You choose the engine per task. To try the workflow, configure a model, open **Templates**, choose **AI workflow**, review the notes and enable **Require approval**.
- The planning response must contain only a JSON object such as `{"tools":["summary","checklist"]}`. Only the three read-only text tools are accepted. The server rejects unknown tools, duplicate entries and arbitrary arguments.
- Relay never treats output as executable code. Each selected tool processes the same source. The final request includes the source and up to 3,000 characters of findings per tool.
- An idle deadline resets on actual model progress. Unrelated stream heartbeats cannot extend it. Cancel interrupts both the active request and any remaining steps.
- The approval covers the entire run, including both calls. Do not paste private data unless the configured provider is appropriate for that content. For local-only use, keep AI disabled.

## Run the tests

Run `npm test` for automated tests. Run `npm run build` to type-check and compile both sides, then `npm run smoke` for a browser walkthrough. The browser check needs Chrome or Edge. Set `CHROME_PATH` if the executable is in a custom location. The smoke test uses a separate database and an in-process model fixture on the loopback interface. No API key or paid requests are needed. The fixture tests integration, not the quality of a live model.
