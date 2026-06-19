#!/usr/bin/env node
// codex-fp: file-prefetch mode for codex 0.39 + MiniMax
// Workaround for codex 0.39's Linux bubblewrap sandbox bug
// (where spaces in tool_call args become "&&").
// Reads files ahead of time, embeds their contents in the prompt,
// and avoids invoking codex 0.39's broken tool-calling loop.
//
// Usage:
//   codex-fp [options] <prompt>
//   echo "summarize" | codex-fp --files src/App.tsx
//
// See README.md for full documentation.

import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const args = process.argv.slice(2);

function help() {
  console.log(`Usage: codex-fp [options] <prompt>

Reads the given files and embeds their contents at the top of the
prompt, then runs \`codex exec\`. This avoids codex 0.39's bubblewrap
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
  codex-fp --files "src/App.tsx,src/main.tsx" --model MiniMax-M3 \\
            --workdir /path/to/project "重构这两个文件"

Exit code matches codex's exit code.`);
  process.exit(0);
}

let files = null;
let model = null;
let resumeLast = false;
let resumeId = null;
let workdir = null;
let sandboxMode = 'read-only';
const positional = [];

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  switch (arg) {
    case '--files':
      files = args[++i];
      break;
    case '--model':
      model = args[++i];
      break;
    case '--resume-last':
      resumeLast = true;
      break;
    case '--resume':
      resumeId = args[++i];
      break;
    case '--workdir':
      workdir = args[++i];
      break;
    case '--sandbox':
      sandboxMode = args[++i];
      break;
    case '-h':
    case '--help':
      help();
      break;
    default:
      if (arg.startsWith('-')) {
        console.error(`Unknown option: ${arg}`);
        process.exit(1);
      }
      positional.push(arg);
  }
}

let prompt = positional.join(' ').trim();

// If no positional prompt, try stdin (unless TTY).
if (!prompt && !process.stdin.isTTY) {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
  }
  prompt = chunks.join('').trim();
}

if (!prompt) {
  console.error('Error: no prompt provided. Pass as argument or via stdin.');
  console.error('Try --help for usage.');
  process.exit(2);
}

// Read each file. Missing files are warned and skipped, not fatal.
const fileChunks = [];
if (files) {
  for (const rawPath of files.split(',')) {
    const p = rawPath.trim();
    if (!p) continue;
    const absPath = resolve(p);
    if (!existsSync(absPath)) {
      console.error(`[codex-fp] warning: file not found, skipping: ${p}`);
      continue;
    }
    const content = readFileSync(absPath, 'utf8');
    // Truncate huge files so the prompt doesn't explode
    const truncated = content.length > 50000
      ? content.slice(0, 50000) + '\n\n...[truncated, file is ' + content.length + ' chars]...'
      : content;
    fileChunks.push(`<file path="${p}">\n${truncated}\n</file>`);
  }
}

const finalPrompt = fileChunks.length > 0
  ? `[用户提供的文件]\n${fileChunks.join('\n\n')}\n[/文件结束]\n\n${prompt}`
  : prompt;

// Build codex 0.39 command.
// Note: codex 0.39 doesn't support --max-output / --no-git / --workdir flags.
// Use `resume <id>` subcommand, not --resume flag.
const codexArgs = [
  'exec',
  finalPrompt,
  '--skip-git-repo-check',
  '--color', 'never',
  '--sandbox', sandboxMode,
];

if (model) codexArgs.push('-m', model);
if (resumeLast) {
  codexArgs.push('resume', '--last');
} else if (resumeId) {
  codexArgs.push('resume', resumeId);
}
// resume <id> + final prompt is a bit awkward with codex 0.39,
// because the resume subcommand takes the prompt as a positional.
// In practice we want to resume AND apply file pre-fetch on top.
// For now: only support --resume-last (most common case).

// For the resume case, codex exec accepts the prompt as the first
// positional after the subcommand. We push it as a second positional.
if (resumeLast || resumeId) {
  // Move the existing prompt to after the resume args.
  // Layout: codex exec [subcommand args] --skip-git-repo-check ... [prompt]
  // We'll just push prompt at the end.
  codexArgs.push(finalPrompt);
}

const cwd = workdir ? resolve(workdir) : process.cwd();
const proc = spawn('codex', codexArgs, {
  cwd,
  stdio: ['inherit', 'inherit', 'inherit'],
  env: {
    ...process.env,
    // Make sure codex can find the config in the user's home even when
    // a different --workdir is in effect.
    HOME: process.env.HOME || require('node:os').homedir(),
  },
});

proc.on('exit', (code, signal) => {
  if (signal) {
    console.error(`[codex-fp] codex terminated by signal: ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});

proc.on('error', (err) => {
  console.error(`[codex-fp] failed to spawn codex: ${err.message}`);
  console.error('Is codex installed and on PATH? Try: npm i -g @openai/codex@0.39.0');
  process.exit(127);
});
