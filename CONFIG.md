# Cloud Configuration

Use `cloud.config.js` to select skills in a repository and `build.config.js` to prepare an
individual skill for Codex Cloud. See [`cloud package`](./CLI.md#codex-tools-cloud-package)
and [`cloud verify`](./CLI.md#codex-tools-cloud-verify) for commands and options.

- [Discovery](#discovery)
- [`cloud.config.js`](#cloudconfigjs)
  - [`skills`](#skills)
- [`build.config.js`](#buildconfigjs)
  - [`copy`](#copy)
  - [`entrypoints`](#entrypoints)
  - [`guidance`](#guidance)
  - [`render`](#render)
    - [Delimiters](#delimiters)
    - [Value functions](#value-functions)
  - [`symlinks`](#symlinks)
- [Packaged files](#packaged-files)

## Discovery

Both files are JavaScript modules that default-export an object. The Git checkout needs a
`package.json` with a nonempty `version` string at its root.

```text
package.json
cloud.config.js
guides/
  authoring.md
  development.md
skills/
  writer/
    SKILL.md
    build.config.js
    scripts/
      format.ts
      preview.mjs
      write.js
      write.test.js
```

Pass a config path to either command to use that file directly. Otherwise, Codex Tools searches
from the current directory up to the Git root. It prefers the nearest `build.config.js` beside a
tracked `SKILL.md`. If there is none, it uses the nearest `cloud.config.js`.

In this layout, running from `skills/writer/scripts/` selects only the writer skill. Running
from the repository root uses `cloud.config.js`.

## `cloud.config.js`

| Field               | Type               | Required | Default | Behavior                                         |
| ------------------- | ------------------ | -------- | ------- | ------------------------------------------------ |
| [`skills`](#skills) | string or string[] | yes      | none    | Select skills by their tracked `SKILL.md` files. |

### `skills`

Use a repository-relative path such as `'skills/writer/SKILL.md'` for one skill or a glob for
several. This selects every skill directly under `skills/` except `draft`.

```js
// cloud.config.js
export default { skills: ['skills/*/SKILL.md', '!skills/draft/SKILL.md'] };
```

At least one skill must match. `cloud package` prepares each selected skill that has a tracked
`build.config.js` beside its `SKILL.md`. `cloud verify` checks every selected skill, including
those without a build config.

All globs in both files match Git-tracked files, including dotfiles. Patterns starting with `!`
exclude matches regardless of their position in the list.

## `build.config.js`

Place this file beside the skill’s `SKILL.md`. All fields are optional.

| Field                         | Type               | Required | Default  | Behavior                                              |
| ----------------------------- | ------------------ | -------- | -------- | ----------------------------------------------------- |
| [`copy`](#copy)               | string or string[] | no       | `[]`     | Copy shared files from the repository into the skill. |
| [`entrypoints`](#entrypoints) | string or string[] | no       | `[]`     | Bundle commands from the skill directory.             |
| [`guidance`](#guidance)       | string             | no       | `'auto'` | Control command instructions in `SKILL.md`.           |
| [`render`](#render)           | object             | no       | `{}`     | Replace named placeholders in selected files.         |
| [`symlinks`](#symlinks)       | boolean            | no       | `true`   | Replace relative symlinks with their targets.         |

### `copy`

Use paths relative to the repository root. To share one guide, set `copy` to
`'guides/authoring.md'`. To share the whole directory except private drafts, use a list.

```js
// skills/writer/build.config.js
export default { copy: ['guides/**', '!guides/private/**'] };
```

Packaging preserves the directory structure. It copies `guides/authoring.md` to
`skills/writer/guides/authoring.md`. If the skill already has its own `guides/authoring.md`,
that file wins. The shared source stays unchanged.

### `entrypoints`

Use paths relative to the skill directory. Set `entrypoints` to `'scripts/write.js'` for one
command or `['scripts/write.js', 'scripts/preview.mjs']` for two. To pick up new commands
automatically, match both extensions and exclude tests.

```js
// skills/writer/build.config.js
export default { entrypoints: ['scripts/*.{js,mjs}', '!scripts/*.test.js'] };
```

In the [example checkout](#discovery), Bun bundles `write.js` and `preview.mjs` in place and
leaves `write.test.js` alone. Entrypoints must end in `.js` or `.mjs`, but their imports can
include TypeScript and CommonJS. For example, `write.js` can import `./format.ts` without
listing it in `entrypoints`. A nonempty set of patterns must match at least one command.

### `guidance`

Place the marker in `SKILL.md` where you want the packaged command instructions to appear.

```md
## Writing a guide

<!-- packaged-execution -->

Run `scripts/write.js` to create the guide.
```

To fail packaging if the marker or command is missing, require both in the build config.

```js
// skills/writer/build.config.js
export default { entrypoints: 'scripts/write.js', guidance: 'on' };
```

| Value    | Behavior                                                                        |
| -------- | ------------------------------------------------------------------------------- |
| `'auto'` | Replace the marker when the skill has commands. Remove it otherwise.            |
| `'on'`   | Require a bundled command and exactly one marker. Replace it with instructions. |
| `'off'`  | Remove the marker.                                                              |

When inserting instructions, Codex Tools rejects repeated markers.

### `render`

Use exact skill-relative paths as keys. Rendering runs after symlink expansion, copying, command
bundling and guidance insertion, so you can render the skill’s copy of a shared guide.

```js
// skills/writer/build.config.js
export default {
  copy: ['guides/**', '!guides/private/**'],
  entrypoints: 'scripts/write.js',
  render: {
    'guides/authoring.md': {
      delimiters: ['{{ }}', '@ @'],
      values: {
        guide_version: ({ version }) => version,
        package_name: ({ package: pkg }) => pkg.name,
        publisher: 'tanaab',
      },
    },
    'guides/development.md': {
      values: { dev_version: ({ getGitVersion }) => getGitVersion() },
    },
  },
};
```

Each file has its own settings.

| Field        | Type     | Required | Default        | Behavior                                                                      |
| ------------ | -------- | -------- | -------------- | ----------------------------------------------------------------------------- |
| `values`     | object   | yes      | none           | Map placeholder names to strings or [value functions](#value-functions).      |
| `delimiters` | string[] | no       | all ten styles | Limit replacements to a nonempty list of supported [delimiters](#delimiters). |

With package version `1.2.3`, `@publisher@ v{{ guide_version }}` becomes `tanaab v1.2.3` in
the packaged `authoring.md`. The GitHub Actions expression `${{ guide_version }}` stays intact
because that file omits `'${{ }}'` from its delimiter list. In `development.md`, all ten styles
are enabled, so `[[ dev_version ]]` picks up the Git version.

Each target must be a regular UTF-8 file inside the skill by the time rendering starts.
Missing files, duplicate paths and unsupported delimiters stop packaging. The build config
and both [inventory files](#packaged-files) are reserved.

#### Delimiters

| Setting    | Placeholder   |
| ---------- | ------------- |
| `'{{ }}'`  | `{{ name }}`  |
| `'${ }'`   | `${name}`     |
| `'${{ }}'` | `${{ name }}` |
| `'@ @'`    | `@name@`      |
| `'<%= %>'` | `<%= name %>` |
| `'[% %]'`  | `[% name %]`  |
| `'{ }'`    | `{name}`      |
| `'#{ }'`   | `#{name}`     |
| `'% %'`    | `%name%`      |
| `'[[ ]]'`  | `[[ name ]]`  |

Spaces and tabs around names are optional. Names can contain ASCII letters, digits, underscores
and dots. Each segment starts with a letter or underscore. Use the full name as the key in
`values`, for example `'package.version'`.

Rendering makes one pass. Unmapped placeholders, `{% … %}` directives and placeholders introduced
by a replacement stay intact.

#### Value functions

Each entry in `values` can be a literal string, an inline function or a reference to your own
function. Pass a named function as `author: getAuthor`. Codex Tools calls it with one context
object when it finds a matching placeholder with an enabled delimiter.

| Input             | Kind           | Type or return type       | Description                                                                                                     |
| ----------------- | -------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `getGitVersion()` | function       | `string`                  | Exact tag at `HEAD` or a reachable tag with the commit count and abbreviated hash, such as `v1.2.3-4-gabc1234`. |
| `package`         | object         | `Record<string, unknown>` | Parsed root `package.json`.                                                                                     |
| `readJson(file)`  | async function | `Promise<unknown>`        | Parse a JSON file relative to the repository root.                                                              |
| `readYaml(file)`  | async function | `Promise<unknown>`        | Parse a YAML file relative to the repository root.                                                              |
| `root`            | constant       | `string`                  | Absolute path to the Git checkout.                                                                              |
| `skillRoot`       | constant       | `string`                  | Absolute path to the skill directory.                                                                           |
| `version`         | constant       | `string`                  | Version from the root `package.json`.                                                                           |

Both readers require a file inside the checkout. If `getGitVersion()` cannot find a reachable
tag, fetch the tag and its history or use `version` for the package version.

This example builds a label from the package and skill path, then looks up the author in two
repository files. The config passes both functions directly to `values`.

```js
// skills/writer/build.config.js
import { relative } from 'node:path';

function getSkillLabel({ root, skillRoot, package: pkg, version }) {
  return `${pkg.name}@${version} (${relative(root, skillRoot)})`;
}

async function getAuthor({ readJson, readYaml }) {
  const authors = await readJson('authors.json');
  const project = await readYaml('project.yml');
  return authors[project.author];
}

export default {
  copy: 'guides/authoring.md',
  render: {
    'guides/authoring.md': {
      values: {
        author: getAuthor,
        skill_label: getSkillLabel,
      },
    },
  },
};
```

For a package named `writer` at version `1.2.3`, with `{"ada": "Ada Lovelace"}` in
`authors.json` and `author: ada` in `project.yml`, the guide changes as follows.

| Shared source                       | Packaged copy                                  |
| ----------------------------------- | ---------------------------------------------- |
| `{{ skill_label }} by {{ author }}` | `writer@1.2.3 (skills/writer) by Ada Lovelace` |

Each function runs once per file and referenced key, even if the placeholder appears several
times. It must return a string or a promise that resolves to a string. A thrown error, rejected
promise or non-string result stops packaging and identifies the file and key.

### `symlinks`

With the default `true`, packaging replaces a relative symlink with the tracked file or
directory it points to. For example, a link at `skills/writer/guide.md` pointing to
`../../guides/authoring.md` becomes a regular file at `skills/writer/guide.md`.
An empty build config (`export default {}`) is enough to materialize links.

Absolute links, cycles and targets outside the checkout or missing from Git fail packaging.
To reject all symlinks in the skill, disable them explicitly.

```js
// skills/writer/build.config.js
export default { symlinks: false };
```

## Packaged files

Include each generated inventory in the release alongside `SKILL.md`. `cloud verify` checks
file sizes and SHA-256 hashes against the inventories without rerunning value functions.

| File                  | Files checked                                    |
| --------------------- | ------------------------------------------------ |
| `runtime-files.json`  | Bundled commands and their resources.            |
| `rendered-files.json` | Each file listed in `render`, after replacement. |

Within each packaged skill, Markdown links can target files or directories; images and icons
require files. Links and bundled command
resources support `.c`, `.css`, `.csv`, `.h`, `.htm`, `.html`, `.js`, `.json`, `.md`, `.mjs`, `.py`,
`.rst`, `.sh`, `.svg`, `.tsv`, `.txt` and `.xml`. Extensions are case-insensitive.

For a YAML starter, link to a Markdown example such as `workflow.yml.md` that names the expected
output file. Inline unsupported command resources into the bundle.

In Markdown under `templates/`, a placeholder such as `{{ docs_url }}` or `DOCS_URL` can replace
the entire link destination, including in a reference definition.
