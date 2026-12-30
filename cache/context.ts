import { homedir } from 'node:os';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import type { AbsentCheck, CodexToolsOptions, MissingTarget } from '../codex/options.ts';
import { asError, hasErrorCode } from '../utils/errors.ts';
import isPortableSchema from '../utils/is-portable-schema.ts';
import parseToml from '../utils/parse-toml.ts';
import { selection } from './selection.ts';

type UnknownRecord = Record<string, unknown>;

/** names the source plugin, its compatibility version, and its package release. */
export interface PluginIdentity {
  name: string;
  version: string | null;
  packageVersion: string | null;
}

/** resolved cache ownership, marketplace selection, and missing-installation policy. */
export interface CacheConfiguration {
  managedPaths: readonly string[] | null;
  excludeNames: readonly string[];
  marketplace: string | null;
  missingTarget: MissingTarget;
  absentCheck: AbsentCheck;
}

/** describes observable cache compatibility and codex registration state. */
export interface InstallationInspection {
  cachePath: string | null;
  cachePresent: boolean;
  name: string | null;
  version: string | null;
  compatible: boolean;
  issue: string | null;
  installed: boolean;
  layoutVerified: boolean;
  registered: boolean | null;
  enabled: boolean | null;
}

/** describes one cache-layout candidate before a final target is selected. */
export interface InstallationCandidate extends Omit<
  InstallationInspection,
  'installed' | 'layoutVerified' | 'registered' | 'enabled'
> {
  marketplace: string;
  directory: string;
}

/** contains the validated source, selected target, configuration, and diagnostics for an operation. */
export interface ResolvedContext {
  repoRoot: string;
  codexHome: string;
  cachePath: string | null;
  marketplace: string | null;
  identity: PluginIdentity;
  config: CacheConfiguration;
  inspection: InstallationInspection;
  candidates: InstallationCandidate[];
  resolutionIssue: string | null;
}

function object(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function segment(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(value);
}

async function json(file: string, optional = false): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (error) {
    if (optional && hasErrorCode(error, 'ENOENT')) return undefined;
    throw error;
  }
}

async function readManifest(root: string): Promise<unknown> {
  const candidate = await json(path.join(root, 'plugin.json'), true);
  if (object(candidate) && isPortableSchema(candidate.$schema)) return candidate;
  return json(path.join(root, '.codex-plugin/plugin.json'));
}

async function directories(root: string): Promise<string[]> {
  try {
    return (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return [];
    throw error;
  }
}

function stringList(value: unknown, fallback: readonly string[]): readonly string[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('Invalid package.json codexTools configuration.');
  }
  return value;
}

function managedList(value: unknown): readonly string[] | null {
  if (value === undefined || value === null) return null;
  return stringList(value, []);
}

function missingTarget(value: unknown): MissingTarget {
  if (value === undefined) return 'require-installed';
  if (value !== 'require-installed' && value !== 'create') {
    throw new Error('Invalid cache compatibility setting.');
  }
  return value;
}

function absentCheck(value: unknown): AbsentCheck {
  if (value === undefined) return 'fail';
  if (value !== 'fail' && value !== 'neutral') {
    throw new Error('Invalid cache compatibility setting.');
  }
  return value;
}

function marketplaceName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (!segment(value)) throw new Error('Invalid marketplace name.');
  return value;
}

/**
 * checks a cache manifest against the expected plugin name and version. reports absence,
 * malformed metadata, and mismatches in the result.
 *
 * @example
 * check whether a specific cache contains the expected plugin version.
 *
 * ```js
 * import { inspectInstallation } from '@tanaab/codex-tools';
 *
 * const cache = await inspectInstallation('/path/to/cache', { name: 'my-plugin', version: '1.2.3' });
 * if (!cache.compatible) console.error(cache.issue);
 * ```
 *
 * @throws on other filesystem read failures.
 */
export async function inspectInstallation(
  cachePath: string,
  identity: Pick<PluginIdentity, 'name' | 'version'>,
): Promise<
  Omit<InstallationInspection, 'installed' | 'layoutVerified' | 'registered' | 'enabled'>
> {
  const result: Omit<
    InstallationInspection,
    'installed' | 'layoutVerified' | 'registered' | 'enabled'
  > = {
    cachePath,
    cachePresent: false,
    name: null,
    version: null,
    compatible: false,
    issue: 'cache path is missing',
  };
  try {
    const stats = await lstat(cachePath);
    result.cachePresent = true;
    if (!stats.isDirectory()) return { ...result, issue: 'cache path is not a directory' };
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return result;
    throw error;
  }
  let manifest: unknown;
  try {
    manifest = await readManifest(cachePath);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return { ...result, issue: 'cached plugin manifest is missing' };
    }
    if (error instanceof SyntaxError) {
      return { ...result, issue: 'cached plugin manifest is invalid JSON' };
    }
    throw error;
  }
  const version = object(manifest) ? manifest.version : undefined;
  if (object(manifest)) {
    result.name = typeof manifest.name === 'string' ? manifest.name : null;
    result.version = typeof version === 'string' ? version : null;
  }
  result.issue =
    result.name !== identity.name
      ? 'cached plugin name does not match source'
      : version !== (identity.version ?? undefined)
        ? 'cached plugin version does not match source'
        : null;
  result.compatible = result.issue === null;
  return result;
}

/**
 * resolves a source plugin and at most one safe cache target without mutation.
 *
 * `package.json` supplies a fallback version when the plugin manifest has none. explicit options
 * override `codexTools` settings. the result reports ambiguous or unsupported cache layouts.
 * @example
 * find the matching cache for a selected marketplace.
 *
 * ```js
 * import { resolveContext } from '@tanaab/codex-tools';
 *
 * const { cachePath, resolutionIssue } = await resolveContext({
 *   repoRoot: '/path/to/plugin',
 *   marketplace: 'personal',
 * });
 * console.log(cachePath ?? resolutionIssue ?? 'No matching cache found.');
 * ```
 *
 * @throws when source metadata or configuration is invalid, paths are unsafe, or required state
 * cannot be read.
 */
export async function resolveContext(options: CodexToolsOptions = {}): Promise<ResolvedContext> {
  let repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  let identity: PluginIdentity;
  let declaredValue: unknown = {};
  try {
    repoRoot = await realpath(repoRoot);
    const pluginValue = await readManifest(repoRoot);
    if (
      !object(pluginValue) ||
      !segment(pluginValue.name) ||
      (pluginValue.version !== undefined &&
        (typeof pluginValue.version !== 'string' || !pluginValue.version))
    ) {
      throw new Error('Source package/plugin identity is invalid.');
    }
    const pkg = await json(path.join(repoRoot, 'package.json'), true);
    let packageVersion: string | null = null;
    if (pkg !== undefined) {
      if (!object(pkg) || typeof pkg.version !== 'string' || !pkg.version)
        throw new Error('Source package/plugin identity is invalid.');
      packageVersion = pkg.version;
      declaredValue = pkg.codexTools ?? {};
    }
    identity = {
      name: pluginValue.name,
      version: pluginValue.version ?? packageVersion,
      packageVersion,
    };
  } catch (error) {
    const failure = asError(error);
    failure.source = { path: repoRoot, valid: false, issue: failure.message };
    throw failure;
  }

  const known = new Set([
    'managedPaths',
    'excludeNames',
    'marketplace',
    'missingTarget',
    'absentCheck',
  ]);
  if (!object(declaredValue) || Object.keys(declaredValue).some((key) => !known.has(key))) {
    throw new Error('Invalid package.json codexTools configuration.');
  }
  const config: CacheConfiguration = {
    managedPaths: managedList(
      options.managedPaths === undefined ? declaredValue.managedPaths : options.managedPaths,
    ),
    excludeNames: stringList(options.excludeNames ?? declaredValue.excludeNames, []),
    marketplace: marketplaceName(options.marketplace ?? declaredValue.marketplace),
    missingTarget: missingTarget(options.missingTarget ?? declaredValue.missingTarget),
    absentCheck: absentCheck(options.absentCheck ?? declaredValue.absentCheck),
  };
  selection(config);

  const rawHome = path.resolve(
    options.codexHome ?? (process.env.CODEX_HOME || path.join(homedir(), '.codex')),
  );
  let codexHome = rawHome;
  try {
    codexHome = await realpath(rawHome);
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) throw error;
  }
  const cacheRoot = path.join(codexHome, 'plugins/cache');
  let marketplace = config.marketplace;
  let codexConfig: UnknownRecord = {};
  let configObserved = false;
  try {
    const parsed = parseToml(await readFile(path.join(codexHome, 'config.toml'), 'utf8'));
    if (!object(parsed)) throw new Error('Unsupported Codex configuration.');
    codexConfig = parsed;
    configObserved = true;
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) throw error;
  }

  const candidates: InstallationCandidate[] = [];
  for (const market of marketplace ? [marketplace] : await directories(cacheRoot)) {
    for (const directory of await directories(path.join(cacheRoot, market, identity.name))) {
      const candidate = await inspectInstallation(
        path.join(cacheRoot, market, identity.name, directory),
        identity,
      );
      candidates.push({ ...candidate, marketplace: market, directory });
    }
  }
  const matching = candidates.filter((candidate) => candidate.compatible);
  let cachePath = options.cachePathOverride ? path.resolve(options.cachePathOverride) : null;
  if (cachePath && rawHome !== codexHome) {
    const relative = path.relative(rawHome, cachePath);
    if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      cachePath = path.join(codexHome, relative);
    }
  }
  let resolutionIssue: string | null = null;
  if (!cachePath) {
    if (matching.length === 1) {
      const match = matching[0]!;
      cachePath = match.cachePath;
      marketplace = match.marketplace;
    } else {
      resolutionIssue =
        matching.length > 1
          ? 'ambiguous exact-version caches; select --marketplace and/or --cache-path'
          : 'no exact-version cache found; install through Codex or select an explicit raw target';
    }
  }

  const baseInspection = cachePath
    ? await inspectInstallation(cachePath, identity)
    : {
        cachePath: null,
        cachePresent: false,
        name: null,
        version: null,
        compatible: false,
        issue: resolutionIssue,
      };
  let layoutVerified = false;
  if (cachePath) {
    if (baseInspection.cachePresent && baseInspection.issue === 'cache path is not a directory') {
      resolutionIssue = baseInspection.issue;
    }
    const relative = path.relative(cacheRoot, cachePath).split(path.sep);
    const [market, name] = relative;
    if (
      relative.length === 3 &&
      market !== undefined &&
      name !== undefined &&
      relative.every(segment) &&
      name === identity.name
    ) {
      if (marketplace && marketplace !== market) {
        resolutionIssue = 'cache path does not match selected marketplace';
      } else {
        marketplace = market;
        layoutVerified = true;
      }
      if (baseInspection.cachePresent) {
        layoutVerified = layoutVerified && (await realpath(cachePath)) === cachePath;
      }
    }
  }

  const key = marketplace ? identity.name + '@' + marketplace : null;
  const plugins = codexConfig.plugins;
  if (plugins !== undefined && !object(plugins)) {
    throw new Error('Unsupported plugin configuration for selected installation.');
  }
  const configured = key && object(plugins) ? plugins[key] : undefined;
  if (
    configured !== undefined &&
    (!object(configured) ||
      (configured.enabled !== undefined && typeof configured.enabled !== 'boolean'))
  ) {
    throw new Error('Unsupported plugin configuration for selected installation.');
  }
  const registered = key && configObserved ? configured !== undefined : null;
  const enabled =
    object(configured) && typeof configured.enabled === 'boolean' ? configured.enabled : null;
  const inspection: InstallationInspection = {
    ...baseInspection,
    installed: Boolean(
      config.missingTarget !== 'create' &&
      layoutVerified &&
      baseInspection.compatible &&
      !resolutionIssue,
    ),
    layoutVerified,
    registered,
    enabled,
  };
  return {
    repoRoot,
    codexHome,
    cachePath,
    marketplace,
    identity,
    config,
    inspection,
    candidates,
    resolutionIssue,
  };
}
