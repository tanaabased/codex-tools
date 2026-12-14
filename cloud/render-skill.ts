import { lstat, readFile, realpath } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import inside from '../utils/inside.ts';
import { git, type CloudProject, type CloudSkill, type RenderContext } from './cloud-config.ts';
import { placeholders } from './placeholders.ts';

async function repositoryText(root: string, file: string): Promise<string> {
  const absolute = path.resolve(root, file);
  if (path.isAbsolute(file) || !inside(root, absolute))
    throw new Error('Expected a repository-relative file inside the checkout: ' + file);
  const resolved = await realpath(absolute);
  if (!inside(root, resolved) || !(await lstat(resolved)).isFile())
    throw new Error('Expected a regular file inside the checkout: ' + file);
  return readFile(resolved, 'utf8');
}

export async function renderSkill(project: CloudProject, skill: CloudSkill, directory: string) {
  const rendered = new Map<string, Buffer>();
  const context: RenderContext = {
    root: project.root,
    skillRoot: directory,
    package: structuredClone(project.package),
    version: project.version,
    async readJson(file) {
      return JSON.parse(await repositoryText(project.root, file));
    },
    async readYaml(file) {
      return parse(await repositoryText(project.root, file));
    },
    git: {
      describe() {
        try {
          return git(project.root, 'describe', '--tags', 'HEAD').trimEnd();
        } catch (error) {
          throw new Error(
            'Could not describe HEAD. Make a reachable Git tag and its history available.',
            {
              cause: error,
            },
          );
        }
      },
    },
  };
  for (const [file, { styles, values }] of skill.render) {
    const label = path.join(skill.dir, file);
    const target = path.join(directory, file);
    const info = lstatSync(target, { throwIfNoEntry: false });
    if (!info?.isFile() || (await realpath(target)) !== target)
      throw new Error(label + ': render target must be a regular packaged file inside the skill.');
    const bytes = await readFile(target);
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
      throw new Error(label + ': render target must be UTF-8 text.', { cause: error });
    }
    const replacements = new Map<string, string>();
    const segments: string[] = [];
    let end = 0;
    for (const match of placeholders(source)) {
      const value = values.get(match.name);
      if (value === undefined || !styles.has(match.style)) continue;
      let replacement = replacements.get(match.name);
      if (replacement === undefined) {
        try {
          const resolved = typeof value === 'function' ? await value(context) : value;
          if (typeof resolved !== 'string') throw new Error('Expected a string.');
          replacement = resolved;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(
            label + ': could not resolve render value ' + match.name + '. ' + detail,
            {
              cause: error,
            },
          );
        }
        replacements.set(match.name, replacement);
      }
      segments.push(source.slice(end, match.index), replacement);
      end = match.index + match.token.length;
    }
    rendered.set(file, end ? Buffer.from(segments.join('') + source.slice(end)) : bytes);
  }
  return rendered;
}
