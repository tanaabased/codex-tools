import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cloudProject } from './cloud-config.ts';
import { checkCloudSkill } from './cloud-check.ts';
import { packageCloudSkills } from './package-cloud-skills.ts';

describe('cloud skills', () => {
  let root: string;
  const skill = 'skills/make';
  const config = skill + '/build.config.js';
  const marker = '<!-- packaged-execution -->';
  const body = '# make\n' + marker + '\n';
  async function file(name: string, text: string) {
    const target = path.join(root, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  async function settings(value: object, name = config) {
    await file(name, 'export default ' + JSON.stringify(value));
  }
  function track() {
    execFileSync('git', ['add', '.'], { cwd: root });
  }
  async function project(name = 'cloud.config.js') {
    return cloudProject(path.join(root, name));
  }
  async function pack(name?: string) {
    return packageCloudSkills(await project(name), process.env);
  }
  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cloud-test-')));
    execFileSync('git', ['init', '-q'], { cwd: root });
    await file('package.json', '{"name":"cloud-test","version":"1.0.0","type":"module"}');
    await settings(
      { skills: ['skills/*/SKILL.md', 'skills/make/*.md', '!skills/private/**'] },
      'cloud.config.js',
    );
    await file(skill + '/SKILL.md', body);
    await file(skill + '/scripts/run.js', "export {message} from '../../../shared.js';");
    await file('shared.js', "export const message='hello';");
    await file('skills/prose/SKILL.md', '# plain');
    await file('skills/private/SKILL.md', '[bad](missing.md)');
    await settings({ entrypoints: ['!scripts/omit.js', 'scripts/*.js'] });
    await file(skill + '/scripts/omit.js', 'throw Error()');
    track();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('prefers an ancestor build config, then the closest cloud config, and honors explicit custom names', async () => {
    const cwd = process.cwd();
    await settings({ skills: 'skills/prose/SKILL.md' }, skill + '/scripts/cloud.config.js');
    await settings({}, skill + '/my-empty.mjs');
    await settings({ skills: 'skills/prose/SKILL.md' }, 'chosen.mjs');
    try {
      process.chdir(path.join(root, skill, 'scripts'));
      assert.deepEqual(
        (await cloudProject()).skills.map((s) => s.dir),
        [skill],
      );
      await rm(path.join(root, config));
      assert.deepEqual(
        (await cloudProject()).skills.map((s) => s.dir),
        ['skills/prose'],
      );
      assert.deepEqual((await project(skill + '/my-empty.mjs')).skills[0]?.entries, []);
      assert.deepEqual(
        (await project('chosen.mjs')).skills.map((s) => s.dir),
        ['skills/prose'],
      );
      await assert.rejects(project('typo.mjs'), /typo.mjs/);
      await rm(path.join(root, skill, 'scripts/cloud.config.js'));
      await rm(path.join(root, 'cloud.config.js'));
      await assert.rejects(cloudProject(), /No build.config.js or cloud.config.js/);
    } finally {
      process.chdir(cwd);
    }
  });

  it('discovers unique tracked skills and keeps excluded skills and config-free prose untouched', async () => {
    const selected = await project();
    assert.deepEqual(
      selected.skills.map((s) => s.dir),
      [skill, 'skills/prose'],
    );
    assert.deepEqual(selected.skills[0]?.entries, ['scripts/run.js']);
    await file('skills/not-tracked/SKILL.md', '# other');
    assert.deepEqual(await pack(), [skill]);
    assert.equal(await readFile(path.join(root, 'skills/prose/SKILL.md'), 'utf8'), '# plain');
    assert.match(await readFile(path.join(root, skill + '/scripts/run.js'), 'utf8'), /hello/);
    assert.match(
      await readFile(path.join(root, skill + '/SKILL.md'), 'utf8'),
      /Packaged Command Execution/,
    );
  });

  it('preflights Bun before writing and rejects untracked local imports', async () => {
    const selected = await project();
    await assert.rejects(packageCloudSkills(selected, { PATH: '/nonexistent' }), /Bun.*PATH/);
    assert.equal(await readFile(path.join(root, skill + '/SKILL.md'), 'utf8'), body);
    await file('loose.js', 'export const loose=1');
    await file(skill + '/scripts/run.js', "export {loose} from '../../../loose.js'");
    await assert.rejects(pack(), /tracked.*loose.js/);
  });

  it('bundles TypeScript and CommonJS dependencies behind an mjs entrypoint', async () => {
    await settings({ entrypoints: 'scripts/start.mjs' });
    await file(
      skill + '/scripts/start.mjs',
      "import message from './message.ts'; console.log(message);",
    );
    await file(
      skill + '/scripts/message.ts',
      "import value from './value.cjs'; const message: string = value; export default message;",
    );
    await file(skill + '/scripts/value.cjs', "module.exports = 'bundled';");
    track();
    await pack();
    const standalone = path.join(root, 'standalone.mjs');
    await cp(path.join(root, skill, 'scripts/start.mjs'), standalone);
    assert.equal(execFileSync('bun', [standalone], { encoding: 'utf8' }).trim(), 'bundled');
  });

  it('materializes tracked file and directory links first, then fills missing paths from copy globs', async () => {
    await settings({ copy: ['refs/**', '!refs/omit.md'] });
    await file('refs/style.md', 'common');
    await file('refs/added.md', 'added');
    await file('refs/omit.md', 'omitted');
    await file('team/style.md', 'chosen');
    await mkdir(path.join(root, skill, 'refs'));
    await symlink('../../../team/style.md', path.join(root, skill, 'refs/style.md'));
    await symlink('../../team', path.join(root, skill, 'team'));
    track();
    await file('team/local.md', 'untracked');
    const selected = await project();
    await packageCloudSkills(selected, { PATH: '/nonexistent' });
    const read = (f: string) => readFile(path.join(root, skill, f), 'utf8');
    assert.equal(await read('refs/style.md'), 'chosen');
    assert.equal(await read('team/style.md'), 'chosen');
    assert.ok((await lstat(path.join(root, skill, 'team'))).isDirectory());
    assert.equal(await read('refs/added.md'), 'added');
    for (const missing of ['refs/omit.md', 'team/local.md', 'runtime-files.json'])
      await assert.rejects(read(missing), { code: 'ENOENT' });
    assert.ok(!(await read('SKILL.md')).includes('packaged'));
  });

  it('should render complete tokens once and verify rendered instructions and bundled commands', async () => {
    const shared = [
      '{{ item.name }}',
      '${item.name}',
      '${{ item.name }}',
      '@item.name@',
      '<%= item.name %>',
      '[% item.name %]',
      '{item.name}',
      '#{item.name}',
      '%item.name%',
      '[[ item.name ]]',
      '{{\titem.name\t}}',
      'DOCS_URL',
      '{{ missing }}',
      '{% fill @item.name@ %}',
      '{% endif %}',
    ].join('\n');
    const copied = '${{ item.name }} {{ item.name }} {item.name} @item.name@\n';
    await file('shared/guide.md', shared);
    await file('shared/copied.md', copied);
    await file('data.json', '{"word":"hello"}');
    await file('data.yml', 'word: world');
    await file(skill + '/SKILL.md', body + '\nversion: {{ ver }}');
    await file(skill + '/scripts/run.js', 'console.log("@version@");');
    await symlink('../../shared/guide.md', path.join(root, skill, 'guide.md'));
    await file(
      config,
      `export default {
      copy: ['shared/copied.md'],
      entrypoints: 'scripts/run.js',
      render: {
        'guide.md': { values: {
          'item.name': async ({root, skillRoot, package: pkg, readJson, readYaml}) => {
            if (skillRoot !== root + '/skills/make') throw Error('wrong skill root');
            const json = await readJson('data.json');
            const yaml = await readYaml('data.yml');
            return pkg.name + ' ' + json.word + ' ' + yaml.word + ' {{ missing }}';
          },
          missing: '{{ introduced }}',
          introduced: 'must not appear',
          endif: 'must not appear',
        }},
        'shared/copied.md': { delimiters: ['{{ }}', '{ }'], values: {'item.name': 'copied'} },
        'SKILL.md': { values: { ver: ({version}) => version } },
        'scripts/run.js': { values: { version: ({version}) => version } },
      },
    };`,
    );
    track();
    const selected = await project();
    await packageCloudSkills(selected, process.env);
    const read = (relative: string) => readFile(path.join(root, skill, relative), 'utf8');
    const guide = await read('guide.md');
    assert.deepEqual(guide.split('\n'), [
      ...Array<string>(11).fill('cloud-test hello world {{ missing }}'),
      'DOCS_URL',
      '{{ introduced }}',
      '{% fill @item.name@ %}',
      '{% endif %}',
    ]);
    assert.equal(await read('shared/copied.md'), '${{ item.name }} copied copied @item.name@\n');
    assert.equal(await readFile(path.join(root, 'shared/guide.md'), 'utf8'), shared);
    assert.equal(await readFile(path.join(root, 'shared/copied.md'), 'utf8'), copied);
    assert.match(await read('SKILL.md'), /Packaged Command Execution/);
    assert.match(await read('SKILL.md'), /version: 1\.0\.0/);
    assert.equal(
      execFileSync('bun', [path.join(root, skill, 'scripts/run.js')], { encoding: 'utf8' }).trim(),
      '1.0.0',
    );
    const artifact = path.join(root, 'extracted');
    await cp(path.join(root, 'skills'), path.join(artifact, 'skills'), { recursive: true });
    const verify = () => checkCloudSkill(selected, selected.skills[0]!, artifact);
    await verify();
    await file('extracted/' + skill + '/guide.md', 'altered');
    await assert.rejects(verify(), /guide\.md: .*differs from rendered-files\.json/);
    await file('extracted/' + skill + '/guide.md', guide);
    await file('extracted/' + skill + '/rendered-files.json', '[]');
    await assert.rejects(verify(), /render inventory differs from configured targets/);
  });

  for (const [reason, label, error] of [
    ['a multiline string literal', 'first\nsecond', /scripts\/run\.js: .*syntax.*unterminated/i],
    [
      'an invalid break',
      'first"); break; console.log("second',
      /scripts\/run\.js: .*syntax.*break/i,
    ],
    [
      'an external import',
      'first"); import "outside"; console.log("second',
      /scripts\/run\.js: .*external dependency: outside/,
    ],
    [
      'an external require',
      'first"); require("outside"); console.log("second',
      /scripts\/run\.js: .*external dependency: outside/,
    ],
  ] as const) {
    it('should reject a rendered command with ' + reason + ' before writing it', async () => {
      const entry = 'scripts/run.js';
      await file(skill + '/' + entry, 'console.log("@label@");');
      await settings({ entrypoints: entry, render: { [entry]: { values: { label } } } });
      track();

      await assert.rejects(pack(), error);
      assert.match(await readFile(path.join(root, skill, entry), 'utf8'), /@label@/);
      for (const name of ['rendered-files.json', 'runtime-files.json'])
        await assert.rejects(lstat(path.join(root, skill, name)), { code: 'ENOENT' });
    });
  }

  it('should describe exact and development Git versions and identify unavailable tag history', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    const commit = (message: string) =>
      git(
        '-c',
        'user.name=Cloud Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--no-gpg-sign',
        '--allow-empty',
        '-qm',
        message,
      );
    for (const name of ['untagged', 'tagged', 'development']) {
      await file(skill + '/' + name + '.md', '{{ version }}');
      await file(
        skill + '/' + name + '.mjs',
        `export default { render: {
        '${name}.md': { values: { version: ({getGitVersion}) => getGitVersion() } },
      } };`,
      );
    }
    track();
    commit('initial');
    await assert.rejects(pack(skill + '/untagged.mjs'), /untagged\.md.*version.*reachable Git tag/);
    git('tag', 'v1.0.0');
    await pack(skill + '/tagged.mjs');
    assert.equal(await readFile(path.join(root, skill, 'tagged.md'), 'utf8'), 'v1.0.0');
    await rm(path.join(root, skill, 'rendered-files.json'));
    commit('development');
    await pack(skill + '/development.mjs');
    assert.match(
      await readFile(path.join(root, skill, 'development.md'), 'utf8'),
      /^v1\.0\.0-1-g[\da-f]{7,}$/,
    );
  });

  it('should report invalid render targets, delimiter options and callback results by file', async () => {
    await file(skill + '/local.md', '{{ version }}');
    const invalid = [
      ['../outside.md', "{values: {version: '1'}}", /outside\.md: render target must be .*inside/],
      ['absent.md', "{values: {version: '1'}}", /absent\.md: render target must be a regular/],
      ['local.md', "{delimiters: ['< >'], values: {}}", /local\.md: unsupported render delimiter/],
      [
        'local.md',
        '{delimiters: [], values: {}}',
        /local\.md: render delimiters must be a nonempty/,
      ],
      [
        'local.md',
        '{values: {version: async () => 1}}',
        /local\.md: could not resolve render value version\. Expected a string/,
      ],
      [
        'local.md',
        "{values: {version: ({readJson}) => readJson('../data.json')}}",
        /local\.md: could not resolve render value version\. Expected a repository-relative/,
      ],
    ] as const;
    for (const [index, [target, settings, error]] of invalid.entries()) {
      const name = skill + '/invalid-' + index + '.mjs';
      await file(name, `export default { render: { '${target}': ${settings} } };`);
      await assert.rejects(pack(name), error);
    }
    assert.equal(await readFile(path.join(root, skill, 'local.md'), 'utf8'), '{{ version }}');
  });

  it('rejects required unmaterialized, escaping and untracked links', async () => {
    await symlink('../../shared.js', path.join(root, skill, 'helper'));
    await settings({ symlinks: false });
    track();
    await assert.rejects(pack(), /enable symlinks/);
    const materialize = skill + '/materialize.mjs';
    await settings({}, materialize);
    await rm(path.join(root, skill, 'helper'));
    await symlink('../../../outside', path.join(root, skill, 'helper'));
    await assert.rejects(pack(materialize), /Invalid.*link/);
    await rm(path.join(root, skill, 'helper'));
    await file('loose.txt', 'untracked');
    await symlink('../../loose.txt', path.join(root, skill, 'helper'));
    await assert.rejects(pack(materialize), /tracked symlink target/);
  });

  it('enforces guidance on and off against the original marker', async () => {
    await settings({ guidance: 'on' });
    track();
    await assert.rejects(pack(), /requires a bundled command/);
    const on = skill + '/on.mjs';
    await settings({ guidance: 'on', entrypoints: 'scripts/run.js' }, on);
    await file(skill + '/SKILL.md', marker + '\n' + marker);
    track();
    await assert.rejects(pack(on), /exactly one/);
    await file(skill + '/SKILL.md', body);
    track();
    await pack(on);
    assert.match(
      await readFile(path.join(root, skill, 'SKILL.md'), 'utf8'),
      /Packaged Command Execution/,
    );
    await file(skill + '/SKILL.md', body);
    await settings({ guidance: 'off', entrypoints: 'scripts/run.js' }, skill + '/off.mjs');
    track();
    await pack(skill + '/off.mjs');
    assert.equal(
      await readFile(path.join(root, skill, 'SKILL.md'), 'utf8'),
      body.replace(marker, ''),
    );
  });

  it('should accept directory links without following unlinked documents during package and verify', async () => {
    await settings({});
    await file(
      skill + '/SKILL.md',
      '[root](./)\n[guides](guides)\n[all](guides/)\n[start](guides/start.md)',
    );
    await file(
      skill + '/guides/start.md',
      '[more](./)\n[examples](../examples/)\n[external](https://example.com/docs/)',
    );
    await file(skill + '/examples/unlinked.md', '[missing](missing.md)');
    track();
    await pack();

    const artifact = path.join(root, 'artifact');
    await cp(path.join(root, 'skills'), path.join(artifact, 'skills'), { recursive: true });
    const selected = await project();
    const verify = () => checkCloudSkill(selected, selected.skills[0]!, artifact);
    await verify();
    await file('artifact/' + skill + '/guides/start.md', '![image](./)');
    await assert.rejects(verify(), /concrete packaged file/);
    await file('artifact/' + skill + '/guides/start.md', '[examples](../examples/)');
    await rm(path.join(artifact, skill, 'examples'), { recursive: true });
    await assert.rejects(verify(), /guides\/start\.md → \.\.\/examples\//);
  });

  it('checks transitive reader links, including cycles, from the linking document', async () => {
    await settings({});
    await file(skill + '/SKILL.md', '[guide][1]\n\n[1]: refs/start.md');
    await file(
      skill + '/refs/start.md',
      '[cycle](../SKILL.md)\n[external](https://example.com)\n[local](#head)',
    );
    track();
    await pack();
    for (const [link, repair] of [
      ['../../../shared.js', 'inside the skill'],
      ['/guides/', 'inside the skill'],
      ['../../', 'inside the skill'],
      ['workflow.yml', 'workflow.yml.md'],
      ['gone.md', 'concrete packaged file'],
      ['missing/', 'concrete packaged file'],
    ] as const) {
      await file(skill + '/refs/workflow.yml', 'key: value');
      await file(skill + '/refs/start.md', '[next](' + link + ')');
      await assert.rejects(
        pack(),
        (error: Error) =>
          error.message.includes(skill + '/refs/start.md') &&
          error.message.includes(link) &&
          error.message.includes(repair),
      );
    }
  });

  it('accepts whole template destinations when packaging and verifying extracted skills', async () => {
    await settings({});
    const starter = skill + '/templates/starter.md';
    await file(skill + '/SKILL.md', '[starter](templates/starter.md)');
    const destinations = [
      '{{compact}}',
      '{{  Docs.url}}',
      '{{docs_url\t\t}}',
      '${\tUrl.Name }',
      '${{ vars.docs_url\t}}',
      '@\tid@',
      '<%= id %>',
      '[% id %]',
      '{ id}',
      '#{id }',
      '%\tid %',
      '[[ name\t ]]',
      'DOCS_URL',
    ];
    const markdown = [
      ...destinations.map((destination, index) => `[inline ${index}](${destination})`),
      '',
      ...destinations.map((_, index) => `[reference ${index}][ref-${index}]`),
      '',
      ...destinations.map((destination, index) => `[ref-${index}]: ${destination}`),
      '[ref-1]: missing-fallback.md',
      '',
      '[See `[literal]({{ example }})`]({{ docs_url }} "title")',
      '[real](../guide.md "A real file")',
      '',
      '```md',
      '[example]({{ docs_url }})',
      '[literal file](not-packaged.md)',
      '[literal reference]: not-packaged.md',
      '```',
    ].join('\n');
    await file(starter, markdown);
    await file(skill + '/guide.md', '# guide');
    track();

    await pack();
    const artifact = path.join(root, 'artifact');
    await cp(path.join(root, 'skills'), path.join(artifact, 'skills'), { recursive: true });
    const selected = await project();
    const verify = () => checkCloudSkill(selected, selected.skills[0]!, artifact);
    await verify();
    for (const directory of [root, artifact])
      assert.equal(await readFile(path.join(directory, starter), 'utf8'), markdown);

    await rm(path.join(artifact, skill, 'guide.md'));
    await assert.rejects(verify(), /templates\/starter\.md → \.\.\/guide\.md/);
    await rm(path.join(root, skill, 'guide.md'));
    track();
    await assert.rejects(pack(), /templates\/starter\.md → \.\.\/guide\.md/);
  });

  it('keeps validating concrete and partial destinations in templates', async () => {
    await settings({});
    const starter = skill + '/templates/starter.md';
    await file(skill + '/SKILL.md', '[starter](templates/starter.md)');
    await file(starter, '# starter');
    track();

    for (const destination of ['LICENSE', '{{id}}/guide.md', '{{id}', '{{id+other}}']) {
      await file(starter, `[placeholder]({{ docs_url }})\n[concrete](${destination})`);
      await assert.rejects(pack(), (error: Error) =>
        error.message.includes('templates/starter.md → ' + destination + ':'),
      );
    }
    await file(skill + '/SKILL.md', '[outside template]({{docs_url}})');
    await assert.rejects(pack(), /SKILL\.md → \{\{docs_url\}\}/);
  });

  it('keeps declared icons and copied command templates valid for their own roles', async () => {
    await settings({ copy: 'templates/**' });
    await file('templates/raw.yml', 'key: value');
    await file('templates/packaged-command-execution.md', 'build only');
    await file(skill + '/agents/openai.yaml', 'interface:\n  icon_small: ./assets/icon.svg');
    await file(skill + '/assets/icon.svg', '<svg/>');
    track();
    await pack();
    assert.equal(await readFile(path.join(root, skill, 'templates/raw.yml'), 'utf8'), 'key: value');
    await assert.rejects(lstat(path.join(root, skill, 'templates/packaged-command-execution.md')), {
      code: 'ENOENT',
    });
    await rm(path.join(root, skill, 'assets/icon.svg'));
    const selected = await project();
    await assert.rejects(
      checkCloudSkill(selected, selected.skills[0]!, root),
      /agents\/openai.yaml.*icon.svg/,
    );
  });

  it('checks the extracted command inventory, bytes and original guidance independently', async () => {
    await pack();
    const artifact = path.join(root, 'artifact');
    await cp(path.join(root, 'skills'), path.join(artifact, 'skills'), { recursive: true });
    const selected = await project();
    const check = () => checkCloudSkill(selected, selected.skills[0]!, artifact);
    await check();
    const inventoryFile = 'artifact/' + skill + '/runtime-files.json';
    const original = await readFile(path.join(root, inventoryFile), 'utf8');
    await file(inventoryFile, JSON.stringify({ ...JSON.parse(original), commands: [] }));
    await assert.rejects(check(), /tracked entrypoints/);
    await file(inventoryFile, original);
    const command = 'artifact/' + skill + '/scripts/run.js';
    const bytes = await readFile(path.join(root, command));
    await writeFile(path.join(root, command), Buffer.alloc(bytes.length));
    await assert.rejects(check(), /SHA-256/);
    await writeFile(path.join(root, command), bytes);
    await file('artifact/' + skill + '/SKILL.md', '# missing guidance');
    await assert.rejects(check(), /guidance/);
    await rm(path.join(artifact, 'skills/prose/SKILL.md'));
    await assert.rejects(checkCloudSkill(selected, selected.skills[1]!, artifact), /SKILL.md/);
  });
});
