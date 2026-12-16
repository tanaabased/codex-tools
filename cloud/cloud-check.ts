import inside from '../utils/inside.ts';
import { lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { Marked, Tokenizer, marked } from 'marked';
import { parse } from 'yaml';
import { git, renderInventory } from './cloud-config.ts';
import type { CloudProject, CloudSkill } from './cloud-config.ts';
import { placeholderPattern } from './placeholders.ts';

export interface FileRecord {
  path: string;
  bytes: number;
  sha256: string;
}
export interface CommandRecord extends FileRecord {
  resources?: FileRecord[];
}

const marker = '<!-- packaged-execution -->';
const readableExtensions = new Set([
  '.c',
  '.css',
  '.csv',
  '.h',
  '.htm',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.py',
  '.rst',
  '.sh',
  '.svg',
  '.tsv',
  '.txt',
  '.xml',
]);

export function runtimeFileRecord(skillDir: string, relative: string, bytes: Buffer): FileRecord {
  if (!readableExtensions.has(path.extname(relative).toLowerCase()))
    throw new Error(
      path.join(skillDir, relative) +
        ': the Cloud reader cannot copy this command resource. Inline it or emit a reader-supported format.',
    );
  return fileRecord(relative, bytes);
}

export function fileRecord(relative: string, bytes: Buffer): FileRecord {
  return {
    path: relative,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const execution = `### Packaged Command Execution

Use the installed skill directory when available. When only reader resources are available, prepare a temporary copy before running the command.

1. Find the command in \`runtime-files.json\`.
2. Copy the command and its listed resources into a fresh temporary directory, preserving their relative paths.
3. Verify each file’s byte length and SHA-256 against the inventory. Stop if a file is missing or differs.

Run the command with Bun from the current project, using the arguments and standard input specified by the skill. Read linked instructions through the skill reader.`;

export function instructions(source: string, skill: CloudSkill): string {
  if (!skill.configured) return source;
  const parts = source.split(marker);
  const enabled = skill.entries.length > 0 && skill.guidance !== 'off';
  if (skill.guidance === 'on' && (!enabled || parts.length !== 2))
    throw new Error(
      skill.dir + ': guidance on requires a bundled command and exactly one ' + marker,
    );
  if (enabled && parts.length > 2) throw new Error(skill.dir + ': repeated ' + marker);
  return parts.join(enabled ? execution : '');
}

const wholeTemplateDestination = new RegExp('^(?:' + placeholderPattern + '|[A-Z][A-Z0-9_]*_URL)$');
const inlineTemplateDestination = new RegExp(
  String.raw`\]\([ \t\n]*(` + placeholderPattern + String.raw`)(?=[ \t\n)])`,
  'g',
);
const referenceTemplateDestination = new RegExp(
  String.raw`\]:[ \t]*(?:\n[ \t]*)?(` + placeholderPattern + String.raw`)(?=[ \t\n]|$)`,
  'g',
);

function tokenizeTemplateDestination<T extends { href: string; raw: string }>(
  source: string,
  candidates: RegExp,
  tokenize: (source: string) => T | undefined,
): T | false {
  // let marked validate the label and title using a temporary markdown-safe destination.
  for (const match of source.matchAll(candidates)) {
    const destination = match[1]!;
    const start = match.index + match[0].length - destination.length;
    const mask = encodeURIComponent(destination);
    const token = tokenize(
      source.slice(0, start) + mask + source.slice(start + destination.length),
    );
    if (token?.href === mask && token.raw.indexOf(mask) === start)
      return {
        ...token,
        href: destination,
        raw: source.slice(0, token.raw.length - mask.length + destination.length),
      };
  }
  return false;
}

const templateMarkdown = new Marked({
  tokenizer: {
    link(source) {
      if (!/^!?\[/.test(source)) return false;
      return tokenizeTemplateDestination(source, inlineTemplateDestination, (input) =>
        Tokenizer.prototype.link.call(this, input),
      );
    },
    def(source) {
      if (!/^ {0,3}\[/.test(source)) return false;
      return tokenizeTemplateDestination(source, referenceTemplateDestination, (input) =>
        Tokenizer.prototype.def.call(this, input),
      );
    },
  },
});

async function checkLinks(root: string, dir: string) {
  const skill = path.join(root, dir);
  const pending = ['SKILL.md'];
  const visited = new Set<string>();
  async function target(source: string, href: string, kind: 'link' | 'image' | 'icon') {
    const fail = (repair: string) => new Error(dir + '/' + source + ' → ' + href + ': ' + repair);
    let raw: string;
    try {
      raw = decodeURIComponent(href.split('#')[0]!);
    } catch {
      throw fail('use a valid relative URL for this file.');
    }
    const base = kind === 'icon' ? '.' : path.dirname(source);
    const absolute = path.resolve(skill, base, raw);
    if (path.isAbsolute(raw) || !inside(skill, absolute))
      throw fail('move the target inside the skill and update this link.');
    const info = lstatSync(absolute, { throwIfNoEntry: false });
    const directory = kind === 'link' && info?.isDirectory();
    if (!info || (!directory && !info.isFile()) || (await realpath(absolute)) !== absolute)
      throw fail(
        kind === 'link'
          ? 'link a concrete packaged file or directory inside the skill.'
          : 'link a concrete packaged file inside the skill.',
      );
    if (directory || kind === 'icon') return;
    const extension = path.extname(absolute).toLowerCase();
    if (!readableExtensions.has(extension))
      throw fail(
        'link an annotated Markdown file such as references/' +
          path.basename(raw) +
          '.md and include the intended output filename.',
      );
    if (extension === '.md') pending.push(path.relative(skill, absolute));
  }
  while (pending.length) {
    const source = pending.pop()!;
    if (visited.has(source)) continue;
    visited.add(source);
    const template = source.startsWith('templates' + path.sep);
    const markdown = template ? templateMarkdown : marked;
    const links: { href: string; type: 'link' | 'image' }[] = [];
    markdown.walkTokens(
      markdown.lexer(await readFile(path.join(skill, source), 'utf8')),
      (token) => {
        if (
          (token.type === 'link' || token.type === 'image') &&
          token.href &&
          !(template && wholeTemplateDestination.test(token.href)) &&
          !/^(?:#|\/\/|[a-z][a-z0-9+.-]*:)/i.test(token.href)
        )
          links.push({ href: token.href, type: token.type });
      },
    );
    for (const link of links) await target(source, link.href, link.type);
  }
  const metadata = path.join(skill, 'agents/openai.yaml');
  if (lstatSync(metadata, { throwIfNoEntry: false })) {
    const descriptor = parse(await readFile(metadata, 'utf8'));
    for (const key of ['icon_small', 'icon_large']) {
      const icon = descriptor?.interface?.[key];
      if (icon !== undefined) {
        if (typeof icon !== 'string' || !icon)
          throw new Error(dir + ': invalid ' + key + ' in agents/openai.yaml');
        await target('agents/openai.yaml', icon, 'icon');
      }
    }
  }
}

// packaging replaces the marker in the working tree. the index retains the original document.
function originalInstructions(project: CloudProject, document: string): string {
  const visited = new Set<string>();
  let source = document;
  while (project.tracked.has(source) && !visited.has(source)) {
    visited.add(source);
    const content = git(project.root, 'show', ':' + source);
    if (!git(project.root, 'ls-files', '--stage', '--', source).startsWith('120000 '))
      return content;
    if (path.isAbsolute(content)) break;
    source = path.join(path.dirname(source), content);
  }
  throw new Error(document + ': expected instructions from a tracked file inside the checkout.');
}

async function checkRenderedFiles(skill: CloudSkill, directory: string) {
  if (!skill.render.size) return;
  const inventory = path.join(directory, renderInventory);
  if (!lstatSync(inventory, { throwIfNoEntry: false })?.isFile())
    throw new Error(skill.dir + ': missing ' + renderInventory + ' for configured render targets.');
  const entries: unknown = JSON.parse(await readFile(inventory, 'utf8'));
  if (!Array.isArray(entries) || entries.length !== skill.render.size)
    throw new Error(skill.dir + ': render inventory differs from configured targets.');
  const remaining = new Set(skill.render.keys());
  for (const entry of entries) {
    if (!entry || typeof entry.path !== 'string' || !remaining.delete(entry.path))
      throw new Error(skill.dir + ': render inventory differs from configured targets.');
    const file = path.join(directory, entry.path);
    const label = path.join(skill.dir, entry.path);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile())
      throw new Error(label + ': missing rendered file.');
    const actual = fileRecord(entry.path, await readFile(file));
    if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256)
      throw new Error(label + ': byte length or SHA-256 differs from ' + renderInventory + '.');
  }
}

export async function checkCloudSkill(
  project: CloudProject,
  skill: CloudSkill,
  root: string,
  source?: string,
) {
  const directory = path.join(root, skill.dir);
  if ((await realpath(directory)) !== directory)
    throw new Error(skill.dir + ': package a regular directory at the expected skill path.');
  const files = await readdir(directory, { withFileTypes: true, recursive: true });
  for (const file of files)
    if (file.isSymbolicLink())
      throw new Error(
        skill.dir +
          ': materialize packaged symlink ' +
          path.relative(directory, path.join(file.parentPath, file.name)),
      );
  await checkLinks(root, skill.dir);
  await checkRenderedFiles(skill, directory);
  if (!skill.render.has('SKILL.md')) {
    const document = path.join(skill.dir, 'SKILL.md');
    const original = source ?? originalInstructions(project, document);
    if ((await readFile(path.join(root, document), 'utf8')) !== instructions(original, skill))
      throw new Error(
        document +
          ': packaged instructions differ from the original input and configured execution guidance.',
      );
  }
  const inventoryPath = path.join(directory, 'runtime-files.json');
  if (!skill.entries.length) {
    if (lstatSync(inventoryPath, { throwIfNoEntry: false }))
      throw new Error(skill.dir + ': unexpected runtime-files.json without commands.');
    return;
  }
  const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));
  if (
    inventory.version !== project.version ||
    inventory.runtime !== 'bun' ||
    !Array.isArray(inventory.commands)
  )
    throw new Error(skill.dir + ': invalid command inventory version, runtime or commands.');
  const commands: CommandRecord[] = inventory.commands;
  const paths = commands.map((c) => c.path).sort();
  if (JSON.stringify(paths) !== JSON.stringify(skill.entries))
    throw new Error(
      skill.dir +
        ': inventory commands differ from tracked entrypoints. Expected ' +
        skill.entries.join(', '),
    );
  for (const command of commands) {
    for (const record of [command, ...(command.resources ?? [])]) {
      if (
        typeof record.path !== 'string' ||
        path.isAbsolute(record.path) ||
        path.normalize(record.path) !== record.path ||
        !inside(directory, path.join(directory, record.path)) ||
        path.dirname(record.path) !== path.dirname(command.path)
      )
        throw new Error(skill.dir + ': invalid runtime path ' + record.path);
      const bytes = await readFile(path.join(directory, record.path));
      const actual = runtimeFileRecord(skill.dir, record.path, bytes);
      if (actual.bytes !== record.bytes || actual.sha256 !== record.sha256)
        throw new Error(
          skill.dir +
            '/' +
            record.path +
            ': byte length or SHA-256 differs from runtime-files.json.',
        );
    }
  }
}
