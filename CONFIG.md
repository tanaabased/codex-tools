# Cloud Configuration

Use `cloud.config.js` to select skills in a repository and `build.config.js` to prepare an
individual skill for Codex Cloud. See [`cloud package`](./CLI.md#codex-tools-cloud-package)
and [`cloud verify`](./CLI.md#codex-tools-cloud-verify) for commands and options.

- [Discovery](#discovery)
- [`cloud.config.js`](#cloudconfigjs)
- [`build.config.js`](#buildconfigjs)
  - [`guidance`](#guidance)
  - [`render`](#render)
    - [Delimiters](#delimiters)
    - [Value functions](#value-functions)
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
      write.js
```

Pass a config path to either command to use that file directly. Otherwise, Codex Tools searches
from the current directory up to the Git root. It prefers the nearest `build.config.js` beside a
tracked `SKILL.md`. If there is none, it uses the nearest `cloud.config.js`.

In this layout, running from `skills/writer/scripts/` selects only the writer skill. Running
from the repository root uses `cloud.config.js`.

## `cloud.config.js`

```js
// cloud.config.js
export default { skills: 'skills/*/SKILL.md' };
```

| Field    | Type               | Required | Default | Behavior                                                                   |
| -------- | ------------------ | -------- | ------- | -------------------------------------------------------------------------- |
| `skills` | string or string[] | yes      | none    | Repository-relative globs that must match at least one tracked `SKILL.md`. |

`cloud package` prepares each selected skill that has a tracked `build.config.js` beside its
`SKILL.md`. `cloud verify` checks every selected skill, including those without a build config.

All globs in both files match Git-tracked files, including dotfiles. Patterns starting with `!`
exclude matches regardless of their position in the list.

## `build.config.js`

```js
// skills/writer/build.config.js
export default {
  copy: ['guides/**', '!guides/private/**'],
  entrypoints: 'scripts/*.js',
};
```

| Field                   | Type               | Required | Default  | Behavior                                                                                                   |
| ----------------------- | ------------------ | -------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `copy`                  | string or string[] | no       | `[]`     | Copy repository-relative matches into the skill at the same relative paths. Preserve existing files.       |
| `entrypoints`           | string or string[] | no       | `[]`     | Bundle skill-relative `.js` or `.mjs` commands. A nonempty selection must match at least one command.      |
| `symlinks`              | boolean            | no       | `true`   | Materialize tracked relative symlinks within the checkout. Set to `false` to reject symlinks in the skill. |
| [`guidance`](#guidance) | string             | no       | `'auto'` | Control command instructions in `SKILL.md`.                                                                |
| [`render`](#render)     | object             | no       | `{}`     | Replace named placeholders in selected files.                                                              |

The example copies `guides/authoring.md` to `skills/writer/guides/authoring.md` unless the
skill already has its own copy. It bundles `scripts/write.js`, whose imports can include
TypeScript or CommonJS. To materialize symlinks without bundling commands, use `export default {}`.

### `guidance`

Place `<!-- packaged-execution -->` in `SKILL.md` where the command instructions should appear.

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
  entrypoints: 'scripts/*.js',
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
      values: { dev_version: ({ git }) => git.describe() },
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
because that file omits `'${{ }}'` from its delimiter list.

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

A function runs once per file and key when an enabled placeholder uses that key. It must return
a string, synchronously or asynchronously. The function receives one object with these properties.

| Input                              | Value                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `root`                             | Absolute path to the Git checkout.                                                                                               |
| `skillRoot`                        | Absolute path to the skill directory.                                                                                            |
| `package`                          | Parsed root `package.json`.                                                                                                      |
| `version`                          | Version string from the root `package.json`.                                                                                     |
| `readJson(file)`, `readYaml(file)` | Asynchronously read and parse a repository-relative file inside the checkout.                                                    |
| `git.describe()`                   | The exact tag at `HEAD` or a description such as `v1.2.3-4-gabc1234`, with the reachable tag, commit count and abbreviated hash. |

A thrown error or a non-string result stops packaging and identifies the file and key.
If `git.describe()` cannot find a reachable tag, fetch the tag and its history or use `version`.

## Packaged files

Include each generated inventory in the release alongside `SKILL.md`. `cloud verify` checks
file sizes and SHA-256 hashes against the inventories without rerunning value functions.

| File                  | Files checked                                    |
| --------------------- | ------------------------------------------------ |
| `runtime-files.json`  | Bundled commands and their resources.            |
| `rendered-files.json` | Each file listed in `render`, after replacement. |

Link to concrete files inside the skill, including from linked Markdown. Links and bundled command
resources support `.c`, `.css`, `.csv`, `.h`, `.htm`, `.html`, `.js`, `.json`, `.md`, `.mjs`, `.py`,
`.rst`, `.sh`, `.svg`, `.tsv`, `.txt` and `.xml`. Extensions are case-insensitive.

For a YAML starter, link to a Markdown example such as `workflow.yml.md` that names the expected
output file. Inline unsupported command resources into the bundle.

In Markdown under `templates/`, a placeholder such as `{{ docs_url }}` or `DOCS_URL` can replace
the entire link destination, including in a reference definition.
