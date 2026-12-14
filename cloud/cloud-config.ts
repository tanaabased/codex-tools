import inside from '../utils/inside.ts';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Minimatch } from 'minimatch';
import { placeholderName, placeholderStyles } from './placeholders.ts';

export const renderInventory = 'rendered-files.json';

export interface RenderTarget {
  styles: Set<string>;
  values: Map<string, string | ((context: RenderContext) => unknown)>;
}

export interface RenderContext {
  root: string;
  skillRoot: string;
  package: Record<string, unknown>;
  version: string;
  readJson: (file: string) => Promise<unknown>;
  readYaml: (file: string) => Promise<unknown>;
  git: { describe: () => string };
}

export interface CloudSkill {
  dir: string;
  configured: boolean;
  entries: string[];
  copies: string[];
  symlinks: boolean;
  guidance: 'on' | 'auto' | 'off';
  render: Map<string, RenderTarget>;
}

export interface CloudProject {
  root: string;
  configPath: string;
  tracked: Set<string>;
  version: string;
  package: Record<string, unknown>;
  skills: CloudSkill[];
}

export function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: 'pipe',
  });
}

function select(files: Iterable<string>, input: unknown, label: string): string[] {
  const patterns: unknown[] = Array.isArray(input) ? input : [input];
  const include: Minimatch[] = [];
  const exclude: Minimatch[] = [];
  for (const item of patterns) {
    if (typeof item !== 'string' || !item || item === '!')
      throw new Error(label + ' expects glob strings.');
    const negative = item.startsWith('!');
    const pattern = new Minimatch(negative ? item.slice(1) : item, {
      dot: true,
      nonegate: true,
      nocomment: true,
    });
    (negative ? exclude : include).push(pattern);
  }
  return [...files]
    .filter((file) => include.some((g) => g.match(file)) && !exclude.some((g) => g.match(file)))
    .sort();
}

async function loadConfig(file: string): Promise<Record<string, unknown>> {
  if ((await realpath(file)) !== file) throw new Error('Expected a regular config path: ' + file);
  const config: unknown = (await import(pathToFileURL(file).href)).default;
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Expected a default-exported config object in ' + file);
  return config as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function renderTargets(input: unknown, dir: string, configName: string) {
  const targets = new Map<string, RenderTarget>();
  if (input === undefined) return targets;
  if (!isRecord(input)) throw new Error(dir + ': render expects an object keyed by filename.');
  for (const [file, target] of Object.entries(input)) {
    const label = path.join(dir, file);
    const relative = path.normalize(file);
    if (
      !file ||
      file.includes('\0') ||
      path.isAbsolute(file) ||
      !inside(dir, path.join(dir, relative)) ||
      path.resolve(dir, relative) === path.resolve(dir)
    )
      throw new Error(label + ': render target must be a file inside the skill.');
    if (
      [renderInventory, 'runtime-files.json', configName]
        .map((name) => name.toLowerCase())
        .includes(relative.toLowerCase())
    )
      throw new Error(label + ': render target is a build config or reserved inventory.');
    if (targets.has(relative)) throw new Error(label + ': duplicate render target.');
    if (!isRecord(target) || !isRecord(target.values))
      throw new Error(label + ': render expects a values object.');
    const { delimiters = placeholderStyles } = target;
    if (!Array.isArray(delimiters) || !delimiters.length)
      throw new Error(label + ': render delimiters must be a nonempty list.');
    const styles = new Set<string>();
    for (const delimiter of delimiters) {
      if (typeof delimiter !== 'string' || !placeholderStyles.includes(delimiter))
        throw new Error(label + ': unsupported render delimiter ' + String(delimiter));
      styles.add(delimiter);
    }
    const values = new Map<string, string | ((context: RenderContext) => unknown)>();
    for (const [name, value] of Object.entries(target.values)) {
      if (!placeholderName.test(name) || (typeof value !== 'string' && typeof value !== 'function'))
        throw new Error(label + ': render value ' + name + ' must be a named string or function.');
      values.set(name, value as string | ((context: RenderContext) => unknown));
    }
    targets.set(relative, { styles, values });
  }
  return targets;
}

export async function cloudProject(
  explicit?: string,
  command: 'cloud package' | 'cloud verify' = 'cloud package',
): Promise<CloudProject> {
  const start = await realpath(explicit ? path.dirname(path.resolve(explicit)) : process.cwd());
  let checkout: string;
  try {
    checkout = git(start, 'rev-parse', '--show-toplevel').trimEnd();
  } catch (error) {
    if (command !== 'cloud verify') throw error;
    throw new Error(
      'Command inventory completeness could not be established without a usable source checkout. ' +
        'Run cloud verify from the source checkout or pass its config path before --package.',
      { cause: error },
    );
  }
  const root = await realpath(checkout);
  const ancestors = [];
  for (let dir = start; inside(root, dir); dir = path.dirname(dir)) {
    ancestors.push(dir);
    if (dir === root) break;
  }
  const tracked = new Set(git(root, 'ls-files', '--cached', '-z').split('\0').filter(Boolean));
  const isSkill = (dir: string) => tracked.has(path.relative(root, path.join(dir, 'SKILL.md')));
  let file = explicit && path.join(start, path.basename(explicit));
  if (!file) {
    const skill = ancestors.find(
      (dir) => isSkill(dir) && existsSync(path.join(dir, 'build.config.js')),
    );
    const cloud = ancestors.find((dir) => existsSync(path.join(dir, 'cloud.config.js')));
    if (skill) file = path.join(skill, 'build.config.js');
    else if (cloud) file = path.join(cloud, 'cloud.config.js');
    else
      throw new Error(
        'No build.config.js or cloud.config.js found through ' +
          root +
          '. Pass an explicit config path.',
      );
  }
  const config = await loadConfig(file);
  const configDir = path.dirname(file);
  const repository = 'skills' in config;
  if (!repository && !isSkill(configDir))
    throw new Error(file + ' must declare skills or sit beside a tracked SKILL.md.');
  if (repository && Object.keys(config).some((k) => k !== 'skills'))
    throw new Error(file + ' mixes skill discovery with unsupported options.');
  const documents = repository
    ? select(
        [...tracked].filter((f) => path.basename(f) === 'SKILL.md'),
        config.skills,
        'skills',
      )
    : [path.relative(root, path.join(configDir, 'SKILL.md'))];
  if (!documents.length) throw new Error('No tracked SKILL.md matched ' + file);
  const skills: CloudSkill[] = [];
  for (const document of documents) {
    const dir = path.dirname(document);
    const standard = path.join(dir, 'build.config.js');
    const configured = !repository || tracked.has(standard);
    const build = !repository
      ? config
      : configured
        ? await loadConfig(path.join(root, standard))
        : {};
    for (const key of Object.keys(build)) {
      if (!['entrypoints', 'copy', 'symlinks', 'guidance', 'render'].includes(key))
        throw new Error(document + ': unknown build option ' + key);
    }
    const { symlinks = true, guidance = 'auto' } = build;
    if (
      typeof symlinks !== 'boolean' ||
      (guidance !== 'on' && guidance !== 'off' && guidance !== 'auto')
    )
      throw new Error(document + ': invalid symlinks or guidance setting.');
    const local = [...tracked].filter((f) => inside(dir, f)).map((f) => path.relative(dir, f));
    const entries = select(local, build.entrypoints ?? [], 'entrypoints');
    for (const entry of entries)
      if (!['.js', '.mjs'].includes(path.extname(entry)))
        throw new Error(path.join(dir, entry) + ': command entrypoints must end in .js or .mjs.');
    if (
      build.entrypoints &&
      (!Array.isArray(build.entrypoints) || build.entrypoints.length) &&
      !entries.length
    )
      throw new Error(document + ': no tracked entrypoints matched.');
    skills.push({
      dir,
      configured,
      entries,
      copies: select(tracked, build.copy ?? [], 'copy'),
      symlinks,
      guidance,
      render: renderTargets(build.render, dir, path.basename(repository ? standard : file)),
    });
  }
  const pkg: unknown = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const version = isRecord(pkg) ? pkg.version : undefined;
  if (!isRecord(pkg) || typeof version !== 'string' || !version)
    throw new Error('Expected a version in package.json.');
  return { root, configPath: file, tracked, version, package: pkg, skills };
}
