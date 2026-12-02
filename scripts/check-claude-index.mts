// Verifies the CLAUDE.md tree (`npm run check-claude-index`): the root CLAUDE.md is the index, so
//  1. every other tracked-or-untracked CLAUDE.md in the repository is linked from it, and
//  2. every CLAUDE.md it links to exists.
// Exits non-zero with one GitHub annotation per problem.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors: string[] = [];

function error(file: string, message: string): void {
  errors.push(`::error file=${file},title=CLAUDE.md index::${message}`);
}

// Tracked files plus untracked ones that are not ignored (node_modules, .cache, CLAUDE.local.md, ...).
const listed = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'CLAUDE.md', '**/CLAUDE.md'],
  { cwd: root, encoding: 'utf8' },
);
const found = new Set(listed.split('\0').filter((p) => p !== '' && existsSync(join(root, p))));

if (!found.has('CLAUDE.md')) {
  error('CLAUDE.md', 'the root CLAUDE.md is missing.');
}

const rootText = existsSync(join(root, 'CLAUDE.md')) ? readFileSync(join(root, 'CLAUDE.md'), 'utf8') : '';
const linked = new Set<string>();
for (const match of rootText.matchAll(/\]\(([^)\s#]*CLAUDE\.md)\)/g)) {
  const target = match[1];
  if (target !== undefined && !/^[a-z]+:/i.test(target)) {
    linked.add(target.replace(/^\.\//, ''));
  }
}

for (const path of [...found].sort()) {
  if (path !== 'CLAUDE.md' && !linked.has(path)) {
    error(path, `${path} is not linked from the index in the root CLAUDE.md (section "Index of scoped CLAUDE.md files").`);
  }
}
for (const path of [...linked].sort()) {
  if (!existsSync(join(root, path))) {
    error('CLAUDE.md', `the index links to ${path}, which does not exist.`);
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`CLAUDE.md index OK: ${linked.size} scoped file(s) linked from the root.`);
