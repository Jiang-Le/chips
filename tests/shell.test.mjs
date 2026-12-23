import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await createServer({
  configFile: false,
  root,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  resolve: { alias: { "@chips/plugin": path.join(root, "src/plugins/sdk.ts") } },
});
after(() => server.close());
const languages = await server.ssrLoadModule("/src/editor/languages.ts");
const documents = await server.ssrLoadModule("/src/app/documents.ts");
const sessions = await server.ssrLoadModule("/src/session.ts");
const { default: plugin } = await server.ssrLoadModule("/examples/plugins/file-runner/index.ts");
const command = plugin.commands.find((item) => item.id === "run-current-file");

function document(overrides = {}) {
  return { id: "shell-test", name: "未命名", content: "echo shell", language: "shell", languageSource: "auto", encoding: "utf-8", lineEnding: "LF", dirty: true, ...overrides };
}

function contextFor(source, executeCommand = async () => ({ command: "test", stdout: "", stderr: "", exitCode: 0, succeeded: true })) {
  const calls = [];
  const views = [];
  let saves = 0;
  const context = {
    getActiveDocument: () => source,
    getDocuments: () => [source],
    saveDocument: async () => { saves++; return true; },
    executeCommand: async (...args) => { calls.push(args); return executeCommand(...args); },
    notify() {},
    openView: (...args) => views.push(args),
  };
  return { context, calls, views, get saves() { return saves; } };
}

test("recognizes Shell filenames, startup files, and extensionless shebangs", () => {
  for (const name of ["script.sh", "SCRIPT.BASH", "run.zsh", "run.ksh", "run.dash", "config.fish", "Run.command", ".profile", ".bashrc", ".bash_profile", ".zshrc", ".zshenv", "/notes/.zprofile"]) {
    assert.equal(languages.languageFromName(name), "shell", name);
  }
  for (const header of ["#!/bin/sh", "#!/bin/bash -eu", "#!/bin/zsh", "#!/usr/bin/env bash", "#!/usr/bin/env -S bash -e -u", "#!/usr/bin/env -S 'bash -eu'", "#!/usr/bin/env /bin/bash"]) {
    assert.equal(languages.languageFromFile("run", `${header}\nprintf 'ok'`), "shell", header);
    assert.equal(languages.inferLanguageFromContent(`${header}\nprintf 'ok'`), "shell", header);
  }
  assert.equal(languages.languageFromFile("note.txt", "some text\n#!/bin/sh"), "text");
  assert.equal(languages.languageFromFile("note.md", "#!/bin/sh"), "markdown");
  assert.equal(languages.inferLanguageFromContent('echo "hello"'), "shell");
  assert.equal(languages.inferLanguageFromContent('export PATH="$PATH:/bin"'), "shell");
  assert.equal(languages.inferLanguageFromContent('{"key": true}'), "json");
  assert.equal(languages.inferLanguageFromContent('const x = 1;\nconsole.log(x);'), "javascript");
  assert.equal(languages.inferLanguageFromContent('def greet():\n    print("hi")'), "python");
  assert.equal(languages.inferLanguageFromContent('# Heading\n\n**text**'), "markdown");
});

test("provides Shell syntax highlighting and function outline", () => {
  const content = '#!/bin/sh\n# comment\ngreet() {\n  echo "$HOME"\n}\nfunction other {\n  true\n}\n';
  const state = EditorState.create({ doc: content, extensions: [languages.languageExtension("shell")] });
  const tokens = [];
  syntaxTree(state).iterate({ enter: (node) => { tokens.push(node.name.toLowerCase()); } });
  assert.ok(tokens.some((name) => name.includes("comment")), tokens.join(","));
  assert.ok(tokens.some((name) => name.includes("string")), tokens.join(","));
  assert.deepEqual(languages.buildOutline(content, "shell").map(({ label, line }) => ({ label, line })), [
    { label: "greet", line: 3 }, { label: "other", line: 6 },
  ]);
});

test("restores old Shell documents while preserving manual choices", () => {
  const saved = document({ path: "/notes/run.sh", name: "run.sh", language: "text", languageSource: "filename" });
  assert.equal(documents.normalizeDocumentLanguage(saved).language, "shell");
  assert.equal(documents.normalizeDocumentLanguage({ ...saved, languageSource: undefined }).language, "shell");
  assert.equal(documents.normalizeDocumentLanguage({ ...saved, languageSource: "manual" }).language, "text");
  assert.equal(documents.documentFromNative({ ...saved, name: "run", content: "#!/bin/zsh\necho ok" }).language, "shell");
  assert.equal(documents.normalizeDocumentLanguage(document({ language: "text" })).language, "shell");
  const restored = sessions.restoreWorkspaceSession({ version: 1, documents: [document()], workspace: {} });
  assert.equal(restored.documents[0].language, "shell");
});

test("selects the declared interpreter and passes arguments separately", async () => {
  for (const [name, content, program, arguments_] of [
    ["run.sh", "echo ok", "sh", []],
    ["run.bash", "echo ok", "bash", []],
    [".zshrc", "echo ok", "zsh", []],
    ["run.sh", "#!/bin/zsh -e\necho ok", "/bin/zsh", ["-e"]],
    ["run.sh", "#!/usr/bin/env bash\necho ok", "bash", []],
    ["run.sh", "#!/usr/bin/env -S bash -e -u\necho ok", "bash", ["-e", "-u"]],
    ["run", "#!/usr/bin/env -S 'bash -eu'\necho ok", "bash", ["-eu"]],
  ]) {
    const source = document({ name, path: `/notes with spaces/${name}`, content });
    const harness = contextFor(source);
    assert.equal(command.isEnabled(harness.context), true);
    await command.run(harness.context);
    assert.equal(harness.saves, 1);
    assert.deepEqual(harness.calls[0], [program, [...arguments_, source.path], "/notes with spaces", undefined]);
    assert.equal(harness.views[0][1].placement, "bottom");
    assert.equal(harness.views[0][1].documentId, source.id);
  }
});

test("keeps read-only, unsupported shebang, and canceled saves from executing", async () => {
  for (const source of [document({ readOnly: true }), document({ content: "#!/usr/bin/python3\nprint(1)" }), document({ content: '#!/usr/bin/env -S "bash\necho ok' })]) {
    assert.equal(command.isEnabled(contextFor(source).context), false);
  }
  const harness = contextFor(document({ path: "/notes/run.sh", name: "run.sh" }));
  harness.context.saveDocument = async () => false;
  await command.run(harness.context);
  assert.equal(harness.calls.length, 0);
  const missing = contextFor(document({ content: "#!/bin/zsh\necho ok" }), async () => { throw new Error("找不到命令: /bin/zsh"); });
  await assert.rejects(command.run(missing.context), /找不到命令/);
  assert.equal(missing.calls.length, 1);
});

test("preserves Python, Node.js, and Go runner selection", async () => {
  for (const [name, language, program, prefix] of [
    ["example.py", "python", "python3", []],
    ["example.js", "javascript", "node", []],
    ["example.go", "go", "go", ["run"]],
  ]) {
    const source = document({ name, path: `/notes/${name}`, language });
    const harness = contextFor(source);
    assert.equal(command.isEnabled(harness.context), true);
    await command.run(harness.context);
    assert.deepEqual(harness.calls[0], [program, [...prefix, source.path], "/notes", undefined]);
  }
  assert.equal(command.isEnabled(contextFor(document({ name: "script.ts", path: "/notes/script.ts", language: "javascript" })).context), false);
});

test("executes saved and unnamed Shell scripts with real interpreters", { skip: process.platform === "win32" }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "chips shell test "));
  const results = [];
  const execute = async (program, args, workingDirectory, temporaryFile) => {
    let temporaryPath;
    try {
      if (temporaryFile) {
        temporaryPath = path.join(directory, `temporary${temporaryFile.suffix}`);
        await writeFile(temporaryPath, temporaryFile.content);
        args = args.map((arg) => arg.replace("{tempFile}", temporaryPath));
      }
      let result;
      try {
        const output = await promisify(execFile)(program, args, { cwd: workingDirectory });
        result = { ...output, exitCode: 0, succeeded: true, command: program };
      } catch (error) {
        result = { stdout: error.stdout, stderr: error.stderr, exitCode: error.code, succeeded: false, command: program };
      }
      results.push(result);
      return result;
    } finally {
      if (temporaryPath) await rm(temporaryPath);
    }
  };
  try {
    await writeFile(path.join(directory, "relative.txt"), "RELATIVE_OK");
    const filename = path.join(directory, "saved file;literal.sh");
    const content = "#!/bin/sh\ncat ./relative.txt\nprintf 'STDERR_OK' >&2\nexit 7\n";
    await writeFile(filename, content, { mode: 0o600 });
    const saved = contextFor(document({ name: path.basename(filename), path: filename, content }), execute);
    await command.run(saved.context);
    assert.equal(results[0].stdout, "RELATIVE_OK");
    assert.equal(results[0].stderr, "STDERR_OK");
    assert.equal(results[0].exitCode, 7);
    assert.equal(await readFile(filename, "utf8"), content);

    const unnamed = contextFor(document({ content: "#!/usr/bin/env -S bash -eu\n[[ 2 -gt 1 ]] && printf 'UNNAMED_OK'\n" }), execute);
    await command.run(unnamed.context);
    assert.equal(unnamed.saves, 0);
    assert.equal(results[1].stdout, "UNNAMED_OK");
    assert.equal(results[1].exitCode, 0);
    await assert.rejects(readFile(path.join(directory, "temporary.sh")), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
