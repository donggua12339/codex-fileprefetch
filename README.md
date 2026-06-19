# codex-fp — file-prefetch mode for Codex CLI

> A workaround for [codex-cli#0.39's Linux bubblewrap sandbox bug](https://github.com/openai/codex),
> which corrupts spaces in tool-call arguments. `codex-fp` reads the files
> you care about ahead of time, embeds their contents directly in the prompt,
> and then runs `codex exec` so the LLM can answer without ever invoking
> the broken tool-calling loop.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## The problem

If you downgrade to `@openai/codex@0.39.0` to keep using OpenAI-compatible
providers (because 0.40+ went all-in on the `responses` API and 0.85+ needs
a ChatGPT login), you quickly discover that on Linux:

```text
$ codex exec "cat src/App.tsx | head -20"
[exec] 'cat && src/App.tsx | head -20' exited -1
Failed to execvp cat && src/App.tsx | head -20: No such file or directory
```

The bubblewrap-based Linux sandbox splits the command into multiple
arguments and joins them with `&&` instead of spaces. **Every shell
command that contains a space fails.** The only safe thing Codex can
do is have a conversation; the moment it tries to read or modify a
file, the sandbox panics.

## The fix: file-prefetch

Instead of letting Codex run `cat` for you, **you** read the file
and paste its contents into the prompt. Codex never has to call a
broken tool.

```bash
$ codex-fp --files "src/App.tsx" "用一句话总结这个文件"
[codex-fp] pre-fetching: src/App.tsx (53245 chars)
[codex-fp] embedded 1 file(s) in prompt
[OpenAI Codex v0.39.0 ...]
[codex] App.tsx 是 Aurora Chess 的根组件，统一编排本地/AI/P2P/...
```

## Installation

```bash
curl -fsSL https://raw.githubusercontent.com/dongua16600/codex-fileprefetch/main/install.sh | sh
```

Or just copy `codex-fp.mjs` into your `PATH` and `chmod +x` it.

Requires:
- Node.js 22+ (for the built-in `node:fs`, `node:child_process` APIs)
- A working `codex` binary on `PATH` (tested with `0.39.0`)
- An OpenAI-compatible provider (e.g. [MiniMax](https://api.MiniMax.com),
  [DeepSeek](https://platform.deepseek.com), or any `chat/completions`
  endpoint reachable from a base URL).

## Usage

```text
codex-fp [options] <prompt>

Reads the given files and embeds their contents at the top of the
prompt, then runs `codex exec`. This avoids codex 0.39's bubblewrap
sandbox bug where spaces in tool_call arguments are corrupted.

Options:
  --files <paths>          Comma-separated file paths to prepend
  --model <model>          Codex model to use (e.g. MiniMax-M3)
  --resume-last            Resume last codex session
  --resume <id>            Resume a specific codex session by id
  --workdir <path>         Codex working directory (default: cwd)
  --sandbox <mode>         read-only | workspace-write | danger-full-access
                           (default: read-only)
  -h, --help               Show this help

When no <prompt> is given as an argument, the prompt is read from stdin.

Examples:
  codex-fp --files src/App.tsx "用三句话总结这个文件"
  echo "解释这段代码" | codex-fp --files src/utils/api.ts
  codex-fp --files "src/App.tsx,src/main.tsx" --model MiniMax-M3 \
            --workdir /path/to/project "重构这两个文件"

Exit code matches codex's exit code.
```

## Why this works

- `codex 0.39` is still the latest version of the open-source Codex CLI
  that supports the standard `chat/completions` API. Newer versions
  (0.40+) are locked to OpenAI's new `responses` API.
- 0.39 has a bug in its Linux sandbox: any shell command with spaces
  is corrupted (`["echo", "hi"]` becomes `echo && hi`).
- 0.39 also doesn't support `--model` in the same way as newer versions,
  and lacks fine-grained approval controls.
- The only reliable workaround is to **never call a tool**. Pre-fetch
  the files the LLM needs to see, paste them in the prompt, and let
  Codex do its single-shot LLM call.

## Config example (MiniMax)

```toml
# ~/.codex/config.toml
model = "MiniMax-M3"
model_provider = "MiniMax"

[model_providers.MiniMax]
name = "MiniMax"
base_url = "http://127.0.0.1:18999/v1"  # local SSE-shim proxy
env_key = "MINIMAX_API_KEY"
```

## Limitations

- **No tool calling.** `codex-fp` only does chat. If you need Codex to
  run `npm test`, write a script, or apply a patch, you'll need a newer
  codex (0.40+) and a `chat→responses` adapter, or use a different
  agent like [opencode](https://github.com/sst/opencode).
- **Prompt size.** Codex 0.39 has a 1M-token context, but a 53KB file
  ≈ 13k tokens. Don't pre-fetch hundreds of files.
- **Read-only by default.** Pass `--sandbox workspace-write` if you
  want Codex to be able to create new files (e.g. write a refactor
  to disk). The bubblewrap bug will still apply for any new shell
  command, so this only really helps for `codex apply`-style flows.

## Related

- [Codex CLI](https://github.com/openai/codex) — the upstream
- [opencode](https://github.com/sst/opencode) — a codex fork that
  works fine on Linux and supports OpenAI-compatible providers
- [MiniMax SSE shim](https://github.com/dongua16600/codex-fileprefetch/wiki/MiniMax-shim)
  — a small Node proxy that strips MiniMax's `<think>` markers and
  rewrites `delta.tool_calls` for codex 0.39 compatibility

## License

[MIT](LICENSE)
