// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

// Run: node --test web/scripts/docs-readiness.test.mjs (from Documentation).
// All writable fixtures stay in this repository's ignored .ai-work directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { PRODUCTS, applyAfterBucketInjections, variantSidebarInjections, applyBuckets, bucketsWithInjectedSections, collectSlugs, convertFile, droppedSidebarEntriesSnapshot, entryToItem, isExcludedRootTocHref, nestedUnder, tocToSidebar, unbucketedSections, walk, writeVariantDocsLanding } from './sync-content.mjs';
import { loadVariantDocsConfig } from './variant-docs-config.mjs';
import { emitDocArtifacts } from './emit-doc-artifacts.mjs';
import { DOC_ARTIFACTS_INTEGRATION, docArtifactsIntegration } from './doc-artifacts-integration.mjs';
import { normalizeMarkdownTables } from './normalize-markdown-tables.mjs';
import { isPrivateDocPath } from './private-doc-paths.mjs';
import { sourceEditUrl } from './source-edit-url.mjs';
import { reposRootFor } from './repos-root.mjs';
import { checkExternalLinks, externalLinkArguments } from './check-external-links.mjs';
import { lintProse } from './lint-prose.mjs';
import { findSiteSyntaxErrors, hasDocfxLeftover } from './lint-docs.mjs';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const fixturesRoot = path.resolve(webRoot, '../.ai-work/docs-readiness');
const privateDirectories = ['.ai-work', '.pi', '.agents', '.ai', '.claude', '.git', '.github', '.vscode'];

// Some tests exercise the real, checked-out client repositories (the sibling clones the
// docs-site workflow provides). On a machine without them they cannot say anything
// true, so they skip with the missing paths named instead of failing for an
// environment reason. In CI a missing checkout is a real fault, so nothing is skipped there.
async function skipUnlessCheckedOut(productKey) {
    const config = await loadVariantDocsConfig();
    const missing = config.axesFor(productKey)
        .flatMap((axis) => [...axis.snippetVariants, ...axis.publicDocsVariants])
        .map((variant) => variant.src)
        .filter((src) => !existsSync(src));
    return missing.length === 0 || process.env.CI
        ? false
        : `needs the ${productKey} variant checkouts, missing: ${[...new Set(missing)].join(', ')}`;
}

async function fixture(context) {
    await fs.mkdir(fixturesRoot, { recursive: true });
    const root = await fs.mkdtemp(path.join(fixturesRoot, 'regression-'));
    context.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

async function put(root, relative, content) {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
    return file;
}

function conversionContext(root, overrides = {}) {
    return {
        dir: root,
        basename: 'index.md',
        srcPath: path.join(root, 'index.md'),
        product: { key: 'fixture', src: root },
        ...overrides,
    };
}

function stubRunner(results) {
    const calls = [];
    const messages = [];
    return {
        calls, messages,
        run: (...args) => { calls.push(args); return results[calls.length - 1]; },
        logger: { log: (message) => messages.push(message), error: (message) => messages.push(message) },
    };
}

const success = { status: 0 };

test('converted product pages link editing to their authored repository, not the synchronized copy', async () => {
    const source = path.join(reposRootFor(webRoot), 'Chronicle/Documentation/get-started/index.mdx');
    const converted = await convertFile('---\ntitle: Get started\n---\n\nStart here.\n', {
        dir: path.dirname(source),
        basename: path.basename(source),
        srcPath: source,
        product: { key: 'chronicle', src: path.dirname(source) },
    });
    assert.match(converted, /editUrl: https:\/\/github\.com\/Cratis\/Chronicle\/edit\/main\/Documentation\/get-started\/index\.mdx/);
});

test('a nested product syncs after the product whose output folder contains it', () => {
    assert.equal(nestedUnder('fundamentals/go', 'fundamentals'), true);
    assert.equal(nestedUnder('fundamentals', 'fundamentals'), false);
    assert.equal(nestedUnder('fundamentalsx/go', 'fundamentals'), false);
    const keys = PRODUCTS.map(product => product.key);
    for (const [index, key] of keys.entries()) {
        const parent = keys.findIndex(candidate => nestedUnder(key, candidate));
        if (parent !== -1) assert.ok(parent < index, `${key} must follow ${keys[parent]} so its sync does not clear it`);
    }
});

test('links to an injected documentation root omit the relative dot segment', async () => {
    const root = path.join(reposRootFor(webRoot), 'Screenplay.CritterStack/Documentation');
    const converted = await convertFile([
        '---', 'title: Critter Stack', '---', '',
        '[Home](index.md) [Directory](./) [Step](index.md?view=model#step)',
    ].join('\n'), conversionContext(root, {
        product: { key: 'screenplay', src: root },
        contentRoot: root,
        slugBase: 'screenplay/ecosystem-examples/critter-stack',
    }));
    assert.match(converted, /\[Home\]\(\/screenplay\/ecosystem-examples\/critter-stack\/\)/);
    assert.match(converted, /\[Directory\]\(\/screenplay\/ecosystem-examples\/critter-stack\/\)/);
    assert.match(converted, /\[Step\]\(\/screenplay\/ecosystem-examples\/critter-stack\/\?view=model#step\)/);
    assert.doesNotMatch(converted, /critter-stack\/\.\//);
});

test('link rewriting leaves fenced code literal while still resolving prose links', async () => {
    const source = path.join(reposRootFor(webRoot), 'Fundamentals.Go/Documentation/dependency-injection.md');
    const body = [
        '---', 'title: DI', '---', '',
        'See [Recipes](recipes.md).', '',
        '```go',
        'value, err := di.Resolve[*report](ctx, s)',
        '_ = `<a href="relative.md">`',
        '```', '',
    ].join('\n');
    const converted = await convertFile(body, {
        dir: path.dirname(source),
        basename: path.basename(source),
        srcPath: source,
        product: { key: 'fundamentals/go', src: path.dirname(source) },
    });
    assert.match(converted, /\[Recipes\]\(\/fundamentals\/go\/recipes\/\)/);
    assert.match(converted, /di\.Resolve\[\*report\]\(ctx, s\)/);
    assert.match(converted, /href="relative\.md"/);
});

test('link rewriting leaves inline code literal while still resolving prose links and MDX href', async () => {
    const source = path.join(reposRootFor(webRoot), 'Fundamentals.Go/Documentation/getting-started.mdx');
    const body = [
        '---', 'title: Decode', '---', '',
        'Call `events.Decode[E](store.EventTypes(), raw)` after reading [Recipes](recipes.md).', '',
        '<a href="concepts.md">Concepts</a>', '',
    ].join('\n');
    const converted = await convertFile(body, {
        dir: path.dirname(source),
        basename: path.basename(source),
        srcPath: source,
        product: { key: 'fundamentals/go', src: path.dirname(source) },
    });
    assert.match(converted, /`events\.Decode\[E\]\(store\.EventTypes\(\), raw\)`/);
    assert.match(converted, /\[Recipes\]\(\/fundamentals\/go\/recipes\/\)/);
    assert.match(converted, /href="\/fundamentals\/go\/concepts\/"/);
});

test('every configured product, family, and variant source has a real repository edit route', async () => {
    const reposRoot = reposRootFor(webRoot);
    const docRepoRoot = path.resolve(webRoot, '..');
    const variants = await loadVariantDocsConfig();
    const variantSources = PRODUCTS.flatMap(product => variants.axesFor(product.key))
        .flatMap(axis => axis.publicDocsVariants ?? [])
        .map(variant => variant.src);
    assert.ok(variantSources.length >= 5, `Expected at least 5 variant public-doc sources, got ${variantSources.length}`);
    const sources = [
        ...PRODUCTS.flatMap(product => [product.src, ...(product.familySources ?? []).map(source => source.src)]),
        ...variantSources,
    ];
    assert.ok(sources.length >= 23, `Expected at least 23 configured product, family, and variant sources, got ${sources.length}`);
    for (const source of sources) {
        assert.match(sourceEditUrl(path.join(source, 'index.md'), reposRoot, docRepoRoot),
            /^https:\/\/github\.com\/Cratis\/[^/]+\/edit\/main\//,
            source);
    }
});

test('private paths are recognized before URL decoding, normalization, and slugification', () => {
    for (const directory of privateDirectories) {
        for (const relative of [`product/${directory}/note.md`, `product\\${directory}\\note.md`, `${directory}/../public.md`]) {
            assert.equal(isPrivateDocPath(relative), true, relative);
        }
    }
    assert.equal(isPrivateDocPath('product/%252eai-work/note.md'), true);
    assert.equal(isPrivateDocPath('product/.PI/note.md'), true);
    assert.equal(isPrivateDocPath('product/ai-workflow/agents.md'), false);
});

test('recursive sync and sidebar discovery exclude tooling directories without altering sources', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, '.github'); // The contributing repo itself is a trusted source root.
    const output = path.join(root, 'generated');
    await put(source, 'index.md', '# Public\n\nPublished content.\n');
    for (const directory of privateDirectories) {
        await put(source, `nested/${directory}/work.md`, '# Private\n\nUnpublished work record.\n');
        await put(source, `nested/${directory}/toc.yml`, '- name: Private\n  href: work.md\n');
    }
    const product = { key: 'fixture', src: source };
    await walk(source, output, product);
    assert.deepEqual((await fs.readdir(output)).sort(), ['index.md', 'nested']);
    assert.deepEqual(await fs.readdir(path.join(output, 'nested')), []);
    const slugs = new Set();
    await collectSlugs(source, 'fixture', slugs);
    assert.deepEqual([...slugs], ['fixture']);
    await put(source, 'toc.yml', privateDirectories.map((directory) => `- name: Private\n  href: nested/${directory}/toc.yml`).join('\n'));
    assert.deepEqual(await tocToSidebar(source, 'fixture'), []);
    assert.equal(await entryToItem({ name: 'Encoded private', href: '%2eai-work/toc.yml' }, source, 'fixture'), null);
    for (const directory of privateDirectories) {
        assert.equal(await fs.readFile(path.join(source, `nested/${directory}/work.md`), 'utf8'), '# Private\n\nUnpublished work record.\n');
    }
});

test('private includes, link rewrites, and aliased includes fail closed', async (context) => {
    const root = await fixture(context);
    const privateFile = await put(root, '.ai-work/work.md', '# Private\n\nDo not publish.\n');
    await fs.symlink(privateFile, path.join(root, 'alias.md'));
    for (const body of ['[!INCLUDE [work](.ai-work/work.md)]', '[!INCLUDE [alias](alias.md)]', '[Work](%2eai-work/work.md)']) {
        await assert.rejects(convertFile(body, conversionContext(root)), /private documentation path/);
    }
    await assert.rejects(walk(root, path.join(root, 'generated'), { key: 'fixture', src: root }), /private documentation path/);
    assert.equal(await fs.readFile(privateFile, 'utf8'), '# Private\n\nDo not publish.\n');
});

test('a link escaping the content root without a public owning repository is left as authored', async (context) => {
    const root = await fixture(context);
    // `Unlisted` is not an allowed public checkout, so there is no repository URL.
    const docs = path.join(root, 'Unlisted', 'Documentation');
    const body = '[`.github/go-modules.json`](../.github/go-modules.json) is the allow-list.';
    const converted = await convertFile(body, conversionContext(docs, {
        product: { key: 'fixture', src: docs }, reposRoot: root, docRepoRoot: path.join(root, 'Documentation'),
    }));
    assert.match(converted, /\]\(\.\.\/\.github\/go-modules\.json\)/);
});

test('links escaping a product docs folder open the file in its owning repository on GitHub', async (context) => {
    const root = await fixture(context);
    const repo = path.join(root, 'Fundamentals.Go');
    const docs = path.join(repo, 'Documentation');
    await put(repo, 'CONTRIBUTING.md', '# Contributing\n');
    await put(repo, 'decisions/0001-decision.md', '# Decision\n');
    // .github is a private segment for site content, but nothing behind an escaping
    // link is copied into the site and the file is public on GitHub, so it gets the
    // same repository URL as any other repository file.
    await put(repo, '.github/go-modules.json', '{}\n');
    const body = [
        'See [contributing](../CONTRIBUTING.md#checks "Checks"), [decisions](../decisions/),',
        '[the decision](../decisions/0001-decision.md), [modules](../.github/go-modules.json)',
        'and [getting started](getting-started.md).',
    ].join('\n');
    const converted = await convertFile(body, {
        dir: docs, basename: 'index.md', srcPath: path.join(docs, 'index.md'),
        product: { key: 'fundamentals/go', src: docs }, reposRoot: root, docRepoRoot: path.join(root, 'Documentation'),
    });
    const base = 'https://github.com/Cratis/Fundamentals.Go';
    assert.ok(converted.includes(`](${base}/blob/main/CONTRIBUTING.md#checks "Checks")`), converted);
    assert.ok(converted.includes(`](${base}/tree/main/decisions)`), converted);
    assert.ok(converted.includes(`](${base}/blob/main/decisions/0001-decision.md)`), converted);
    assert.ok(converted.includes(`](${base}/blob/main/.github/go-modules.json)`), converted);
    assert.ok(converted.includes('](/fundamentals/go/getting-started/)'), converted);
});

test('escaping links to private work paths stay as written and escaping images use the raw form', async (context) => {
    const root = await fixture(context);
    const repo = path.join(root, 'Fundamentals.Go');
    const docs = path.join(repo, 'Documentation');
    await put(repo, '.ai-work/notes.md', 'x');
    await put(repo, '.git/config', 'x');
    await put(repo, 'images/shot.png', 'png');
    const body = '[a](../.ai-work/notes.md) [b](../.git/config) ![s](../images/shot.png?x=1)';
    const converted = await convertFile(body, {
        dir: docs, basename: 'index.md', srcPath: path.join(docs, 'index.md'),
        product: { key: 'fundamentals/go', src: docs }, reposRoot: root, docRepoRoot: path.join(root, 'Documentation'),
    });
    assert.ok(converted.includes('](../.ai-work/notes.md)'), converted);
    assert.ok(converted.includes('](../.git/config)'), converted);
    assert.ok(converted.includes('](https://github.com/Cratis/Fundamentals.Go/raw/main/images/shot.png?x=1)'), converted);
});

test('in-root private assets and absolute private links are refused', async (context) => {
    const root = await fixture(context);
    await put(root, '.ai-work/x.png', 'png');
    for (const body of ['![shot](.ai-work/x.png)', '[x](/.ai-work/x.md)']) {
        await assert.rejects(convertFile(body, conversionContext(root)), /private documentation path/, body);
    }
});

test('a root toc entry for an excluded file is not a dropped entry, unlike nested or ordinary missing pages', async (context) => {
    const root = await fixture(context);
    const product = { key: 'fixture-excluded', src: root, excludeRootFiles: ['project-context.md'] };
    assert.equal(isExcludedRootTocHref('project-context.md', root, [product]), true);
    assert.equal(isExcludedRootTocHref('./project-context.md#purpose', root, [product]), true);
    assert.equal(isExcludedRootTocHref('nested/project-context.md', root, [product]), false);
    assert.equal(isExcludedRootTocHref('project-context.md', path.join(root, 'nested'), [product]), false);

    PRODUCTS.push(product);
    context.after(() => PRODUCTS.splice(PRODUCTS.indexOf(product), 1));
    const before = droppedSidebarEntriesSnapshot().length;
    const slugs = new Set();
    assert.equal(await entryToItem({ name: 'Contributor context', href: 'project-context.md' }, root, 'fixture-excluded', slugs), null);
    assert.equal(droppedSidebarEntriesSnapshot().length, before);
    await entryToItem({ name: 'Nested context', href: 'nested/project-context.md' }, root, 'fixture-excluded', slugs);
    await entryToItem({ name: 'Missing', href: 'missing.md' }, root, 'fixture-excluded', slugs);
    const dropped = droppedSidebarEntriesSnapshot().slice(before).map((entry) => entry.href);
    assert.deepEqual(dropped, ['nested/project-context.md', 'missing.md']);
});

test('absolute public includes respect a trusted root with a private-named ancestor', async (context) => {
    const root = await fixture(context);
    for (const name of ['.github', '.ai-work/public-docs']) {
        const source = path.join(root, name);
        const publicFile = await put(source, 'building.md', '# Building\n\nPublic building instructions.\n');
        const chapter = path.join(source, 'chapter');
        await fs.mkdir(chapter);
        const conversion = { ...conversionContext(source), dir: chapter, srcPath: path.join(chapter, 'index.md'), contentRoot: source };
        const converted = await convertFile(`[!INCLUDE [public](${publicFile})]`, conversion);
        assert.match(converted, /Public building instructions\./);
    }
});

test('trusted include roots still reject private descendants, escapes, and symlink destinations', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, '.github');
    await put(source, 'public.md', '# Public\n\nPublic content.\n');
    const privateFile = await put(source, '.ai-work/work.md', '# Private\n\nDo not publish.\n');
    const escapedFile = await put(root, '.ai-work/work.md', '# Private sibling\n\nDo not publish.\n');
    await fs.symlink(privateFile, path.join(source, 'alias.md'));
    for (const target of [privateFile, escapedFile, '../.ai-work/work.md', `${source}/.ai-work/../public.md`, path.join(source, 'alias.md')]) {
        await assert.rejects(convertFile(`[!INCLUDE [private](${target})]`, conversionContext(source)), /private documentation path/);
    }
});

test('public prose can explain private work policy and public file aliases still sync', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, 'docs');
    const output = path.join(root, 'generated');
    const prose = 'Keep work records in `.ai-work/`, not `.pi` or `.agents`.\n';
    const publicFile = await put(source, 'policy.md', '# Policy\n\n' + prose);
    await fs.symlink(publicFile, path.join(source, 'alias.md'));
    await walk(source, output, { key: 'fixture', src: source });
    assert.ok((await fs.readFile(path.join(output, 'policy.md'), 'utf8')).endsWith(prose));
    assert.equal(await fs.readFile(path.join(output, 'alias.md'), 'utf8'), await fs.readFile(path.join(output, 'policy.md'), 'utf8'));
    await emitDocArtifacts(output, path.join(root, 'dist'));
    assert.ok((await fs.readFile(path.join(root, 'dist/policy.md'), 'utf8')).endsWith(prose));
});

test('repository bootstrap files are excluded from product root but normal docs remain', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, 'contributing');
    const output = path.join(root, 'generated');
    
    // Create bootstrap files at repository root — these should be skipped.
    await put(source, 'AGENTS.md', '# Agents\n\nRead [`.cratis/PROJECT.md`](.cratis/PROJECT.md) before working.\n');
    await put(source, 'CLAUDE.md', '@.cratis/PROJECT.md\n');
    await put(source, 'GEMINI.md', '@.cratis/PROJECT.md\n');
    await put(source, 'README.md', '# Contributing\n\nRepository landing.\n');
    
    // Create legitimate documentation that happens to mention these names.
    await put(source, 'index.md', '# Contributing\n\nWelcome to the contributing guide.\n');
    await put(source, 'guides/working-with-agents.md', '# Working with Agents\n\nThis guide explains agent workflows.\n');
    
    // Create a nested agents.md that IS legitimate documentation.
    await put(source, 'tools/agents.md', '# Agent Tools\n\nDocumentation about agent tooling.\n');
    
    const product = { key: 'contributing', src: source };
    await walk(source, output, product);
    
    // Bootstrap files should be excluded from output.
    await assert.rejects(fs.access(path.join(output, 'AGENTS.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'agents.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'CLAUDE.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'claude.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'GEMINI.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'gemini.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'README.md')), { code: 'ENOENT' });
    
    // Normal documentation should remain.
    assert.ok(await fs.access(path.join(output, 'index.md')).then(() => true, () => false));
    assert.ok(await fs.access(path.join(output, 'guides/working-with-agents.md')).then(() => true, () => false));
    
    // Nested agents.md in subdirectory should remain — it's legitimate docs.
    assert.ok(await fs.access(path.join(output, 'tools/agents.md')).then(() => true, () => false));
    const nestedAgentsContent = await fs.readFile(path.join(output, 'tools/agents.md'), 'utf8');
    assert.match(nestedAgentsContent, /Agent Tools/);
    
    // Bootstrap files at source should remain untouched.
    assert.equal(await fs.readFile(path.join(source, 'AGENTS.md'), 'utf8'), '# Agents\n\nRead [`.cratis/PROJECT.md`](.cratis/PROJECT.md) before working.\n');
});

test('bootstrap file exclusion applies to family sources and contentRoot overrides', async (context) => {
    const root = await fixture(context);
    const familySource = path.join(root, 'stage-guides');
    const output = path.join(root, 'generated');
    
    // Create bootstrap files in a family source root.
    await put(familySource, 'AGENTS.md', '# Stage Agents\n\nStage-specific bootstrap.\n');
    await put(familySource, 'claude.md', '@.cratis/PROJECT.md\n');
    await put(familySource, 'getting-started.md', '# Getting Started\n\nLegitimate guide.\n');
    
    const product = { key: 'screenplay', src: path.join(root, 'screenplay') };
    await walk(familySource, output, product, { contentRoot: familySource, slugBase: 'screenplay/stage/guides' });
    
    // Bootstrap files should be excluded from family source output.
    await assert.rejects(fs.access(path.join(output, 'AGENTS.md')), { code: 'ENOENT' });
    await assert.rejects(fs.access(path.join(output, 'claude.md')), { code: 'ENOENT' });
    
    // Normal docs should remain.
    assert.ok(await fs.access(path.join(output, 'getting-started.md')).then(() => true, () => false));
});

test('artifact preflight rejects private inputs before emitting any public or private file', async (context) => {
    const root = await fixture(context);
    for (const [index, directory] of privateDirectories.entries()) {
        const source = path.join(root, `source-${index}`);
        const output = path.join(root, `output-${index}`);
        await put(source, 'a-public.md', '# Public\n');
        const privateFile = await put(source, `z-product/${directory}/work.json`, '{"private":true}');
        await assert.rejects(emitDocArtifacts(source, output), /private documentation path/);
        await assert.rejects(fs.access(output), { code: 'ENOENT' });
        assert.equal(await fs.readFile(privateFile, 'utf8'), '{"private":true}');
    }
});

test('artifact preflight rejects symlink aliases into private work', async (context) => {
    const root = await fixture(context);
    const privateFile = await put(root, '.ai-work/work.md', '# Private\n');
    const source = path.join(root, 'docs');
    await fs.mkdir(source);
    await fs.symlink(privateFile, path.join(source, 'public.md'));
    await assert.rejects(emitDocArtifacts(source, path.join(root, 'dist')), /private documentation path/);
});

test('artifact exports match slugged Markdown routes and copy supporting HTML assets', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, 'authored');
    const docs = path.join(root, 'docs');
    const output = path.join(root, 'dist');
    await put(source, 'Guide/index.mdx', '---\ntitle: Guide\n---\n\nPublic body.\n');
    await put(source, 'Guide/Chart.svg', '<svg></svg>');
    await put(source, 'CodeAnalysis/ARC0001.md', '# Rule\n');
    await put(source, 'Statistics/index.md', '[Coverage](coverage.html)\n');
    await put(source, 'Statistics/coverage.html', '<script src="coverage-data.js"></script><script src="coverage-page.js"></script>');
    await put(source, 'Statistics/coverage-data.js', 'const coverage = 1;');
    await put(source, 'Statistics/coverage-page.js', 'console.log(coverage);');
    await walk(source, docs, { key: 'fixture', src: source });
    assert.deepEqual(await emitDocArtifacts(docs, output), { markdownMirrors: 3, staticFiles: 4 });
    assert.equal(await fs.readFile(path.join(output, 'guide.md'), 'utf8'), await fs.readFile(path.join(docs, 'Guide/index.mdx'), 'utf8'));
    assert.equal(await fs.readFile(path.join(output, 'codeanalysis/arc0001.md'), 'utf8'), await fs.readFile(path.join(docs, 'CodeAnalysis/ARC0001.md'), 'utf8'));
    assert.equal(await fs.readFile(path.join(output, 'statistics.md'), 'utf8'), await fs.readFile(path.join(docs, 'Statistics/index.md'), 'utf8'));
    for (const [asset, synced] of [
        ['guide/chart.svg', 'Guide/Chart.svg'],
        ['statistics/coverage.html', 'Statistics/coverage.html'],
        ['statistics/coverage-data.js', 'Statistics/coverage-data.js'],
        ['statistics/coverage-page.js', 'Statistics/coverage-page.js'],
    ]) {
        assert.equal(await fs.readFile(path.join(output, asset), 'utf8'), await fs.readFile(path.join(docs, synced), 'utf8'));
    }
});

test('the Astro build-completion hook writes slugged Markdown mirrors into the build output', async (context) => {
    const root = await fixture(context);
    const source = path.join(root, 'authored');
    const docs = path.join(root, 'docs');
    const output = path.join(root, 'dist');
    await put(source, 'CodeAnalysis/ARC0001.md', '# Rule\n');
    await put(source, 'Statistics/index.md', '[Coverage](coverage.html)\n');
    await put(source, 'Statistics/coverage.html', '<p>coverage</p>');
    await walk(source, docs, { key: 'fixture', src: source });

    const integration = docArtifactsIntegration(docs);
    assert.equal(integration.name, DOC_ARTIFACTS_INTEGRATION);
    await integration.hooks['astro:build:done']({ dir: pathToFileURL(`${output}${path.sep}`) });

    assert.equal(await fs.readFile(path.join(output, 'codeanalysis/arc0001.md'), 'utf8'), await fs.readFile(path.join(docs, 'CodeAnalysis/ARC0001.md'), 'utf8'));
    assert.equal(await fs.readFile(path.join(output, 'statistics.md'), 'utf8'), await fs.readFile(path.join(docs, 'Statistics/index.md'), 'utf8'));
    assert.equal(await fs.readFile(path.join(output, 'statistics/coverage.html'), 'utf8'), '<p>coverage</p>');
});

// The site config cannot be imported outside a full content sync, so check its
// source: a direct `astro build` only writes the mirrors if the integration is
// registered after page-actions and pointed at the synced documentation root.
test('the site config registers the documentation artifacts integration after page actions', async () => {
    const config = await fs.readFile(path.join(webRoot, 'astro.config.mjs'), 'utf8');
    const registration = config.indexOf("docArtifactsIntegration(fileURLToPath(new URL('./src/content/docs/', import.meta.url)))");
    assert.notEqual(registration, -1, 'astro.config.mjs must register docArtifactsIntegration for src/content/docs');
    const pageActions = config.indexOf('starlightPageActions(');
    assert.notEqual(pageActions, -1, 'expected starlight-page-actions to be configured');
    assert.ok(registration > pageActions, 'the artifacts integration must run after page-actions has copied its files');
});

test('the release digests navigation includes its generated index before the weekly pages', async () => {
    const config = await fs.readFile(path.join(webRoot, 'astro.config.mjs'), 'utf8');
    const navigation = config.match(/const releaseDigestsNavItem = [\s\S]*?;/)?.[0];
    assert.ok(navigation, 'expected the release digests navigation to be configured');
    assert.match(navigation, /items:\s*\[\s*\{ label: 'Overview', slug: 'release-digests' \},\s*\.\.\.releaseDigests\.map/);
});

test('Components buckets classify library and reference sections explicitly', () => {
    const product = PRODUCTS.find(({ key }) => key === 'components');
    assert.ok(product);
    const labels = ['Chat', 'Display', 'Notifications', 'Architecture decisions', 'Renderer adapters'];
    const bucketed = applyBuckets(labels.map((label) => ({ label, slug: `components/${label}` })), product.buckets);
    assert.deepEqual(
        bucketed.find(({ label }) => label === 'Component library').items.map(({ label }) => label),
        ['Chat', 'Display', 'Notifications']
    );
    assert.deepEqual(
        bucketed.find(({ label }) => label === 'Reference').items.map(({ label }) => label),
        ['Architecture decisions', 'Renderer adapters']
    );
});

test('Components recipes bucket claims the Recipes group, not individual recipe titles', async (context) => {
    const product = PRODUCTS.find(({ key }) => key === 'components');
    const root = await fixture(context);
    await put(root, 'toc.yml', [
        '- name: Overview', '  href: index.md',
        '- name: Recipes', '  items:',
        '    - name: Building a form', '      href: building-a-form.md',
        '    - name: A new recipe', '      href: a-new-recipe.md',
        '- name: Troubleshooting', '  href: troubleshooting.md',
    ].join('\n'));
    for (const page of ['index', 'building-a-form', 'a-new-recipe', 'troubleshooting']) await put(root, `${page}.md`, `# ${page}\n`);
    const slugs = new Set();
    await collectSlugs(root, 'components', slugs);
    const items = await tocToSidebar(root, 'components', slugs);
    const bucketed = applyBuckets(items, product.buckets);
    assert.deepEqual(unbucketedSections(items, product.buckets), []);
    assert.deepEqual(
        bucketed.find(({ label }) => label === 'Recipes').items.map(({ label }) => label),
        ['Building a form', 'A new recipe']
    );
    assert.deepEqual(
        bucketed.find(({ label }) => label === 'Reference').items.map(({ label }) => label),
        ['Troubleshooting']
    );
});

test('an unbucketed Components toc section fails the coverage check', () => {
    const product = PRODUCTS.find(({ key }) => key === 'components');
    const items = [{ label: 'Overview' }, { label: 'Chat' }, { label: 'Synthetic unbucketed section' }];
    assert.deepEqual(unbucketedSections(items, product.buckets), ['Synthetic unbucketed section']);
});

test('every top-level section of the Components documentation sits in a bucket', async (context) => {
    const product = PRODUCTS.find(({ key }) => key === 'components');
    if (!existsSync(product.src)) return context.skip('Components documentation is not available in this checkout');
    const slugs = new Set();
    await collectSlugs(product.src, 'components', slugs);
    const items = await tocToSidebar(product.src, 'components', slugs);
    assert.ok(items.length, 'Components documentation must have top-level toc sections');
    assert.deepEqual(unbucketedSections(items, product.buckets), []);
});

function variantAxis(overrides = {}) {
    return {
        key: 'client',
        productKey: 'chronicle',
        macro: 'ChronicleClientTabs',
        syncKey: 'chronicle-client',
        mount: { route: 'clients', landing: {} },
        sidebar: { groupLabel: 'Client SDKs', injectMode: 'after-bucket', anchorBucket: 'Start here', targetBucket: null },
        snippetVariants: [],
        ...overrides,
    };
}

test('a variant macro rejects Markdown sources with a source-path diagnostic', async (context) => {
    const root = await fixture(context);
    const srcPath = path.join(root, 'shared-page.md');
    await assert.rejects(
        convertFile(
            '<ChronicleClientTabs snippet="example" />\n',
            conversionContext(root, {
                basename: 'shared-page.md',
                srcPath,
                product: { key: 'chronicle', src: root },
                variantAxes: [variantAxis({ snippetVariants: [{ key: 'csharp', label: 'C#', src: root }] })],
            })
        ),
        (error) => {
            assert.match(error.message, /Cannot expand ChronicleClientTabs in Markdown source/);
            assert.match(error.message, /shared-page\.md/);
            assert.match(error.message, /rename the source file to \.mdx/);
            return true;
        }
    );
});

test('Markdown comments and autolinks do not prevent fenced macro literals', async (context) => {
    const root = await fixture(context);
    const srcPath = path.join(root, 'shared-page.md');
    const source = '<!-- markdownlint-disable MD013 -->\n\n<https://cratis.io>\n\n```mdx\n<ChronicleClientTabs snippet="missing" />\n```\n';
    const converted = await convertFile(source, conversionContext(root, {
        basename: 'shared-page.md', srcPath,
        product: { key: 'chronicle', src: root },
        variantAxes: [variantAxis()],
    }));
    assert.ok(converted.includes(source.trimEnd()));
    assert.doesNotMatch(converted, /<Tabs syncKey=/);
});

test('MDX parse errors identify their source page', async (context) => {
    const root = await fixture(context);
    const srcPath = path.join(root, 'broken-page.mdx');
    await assert.rejects(
        convertFile('<ChronicleClientTabs snippet="example" />\n\n<!-- markdownlint-disable MD013 -->\n', conversionContext(root, {
            basename: 'broken-page.mdx', srcPath,
            product: { key: 'chronicle', src: root },
            variantAxes: [variantAxis()],
        })),
        (error) => {
            assert.match(error.message, /Failed to parse .*broken-page\.mdx:/);
            assert.match(error.message, /Unexpected character `!`/);
            return true;
        }
    );
});

test('a variant macro expands in MDX and ignores fenced examples', async (context) => {
    const root = await fixture(context);
    const snippets = path.join(root, 'snippets');
    await put(snippets, 'example.md', '```csharp\nstore.Connect();\n```\n');
    const chronicleContext = {
        product: { key: 'chronicle', src: root },
        variantAxes: [variantAxis({ snippetVariants: [{ key: 'csharp', label: 'C#', src: snippets }] })],
    };
    const expanded = await convertFile(
        '<ChronicleClientTabs snippet="example" />\n',
        conversionContext(root, { ...chronicleContext, basename: 'shared-page.mdx', srcPath: path.join(root, 'shared-page.mdx') })
    );
    assert.match(expanded, /import \{ Tabs, TabItem \} from '@astrojs\/starlight\/components';/);
    assert.match(expanded, /<Tabs syncKey="chronicle-client">/);
    assert.match(expanded, /<TabItem label="C#">/);
    assert.match(expanded, /store\.Connect\(\);/);

    const fencedSource = '````mdx\n```\n<ChronicleClientTabs snippet="missing" />\n```\n````\n';
    const fenced = await convertFile(
        fencedSource,
        conversionContext(root, { ...chronicleContext, basename: 'fenced.md', srcPath: path.join(root, 'fenced.md') })
    );
    assert.match(fenced, /<ChronicleClientTabs snippet="missing" \/>/);
    assert.doesNotMatch(fenced, /import \{ Tabs/);
});

test('a snippet outside an owned public repository gets no invented source link', async (context) => {
    const root = await fixture(context);
    const snippets = path.join(root, 'snippets');
    await put(snippets, 'example.md', '```csharp\nstore.Connect();\n```\n');
    const expanded = await convertFile(
        '<ChronicleClientTabs snippet="example" />\n',
        conversionContext(root, {
            basename: 'shared-page.mdx',
            srcPath: path.join(root, 'shared-page.mdx'),
            product: { key: 'chronicle', src: root },
            variantAxes: [variantAxis({ snippetVariants: [{ key: 'csharp', label: 'C#', src: snippets }] })],
        })
    );
    assert.match(expanded, /store\.Connect\(\);/);
    assert.doesNotMatch(expanded, /snippet source on GitHub/);
});

test('the generated Chronicle client SDKs landing carries its configured description', async (context) => {
    const root = await fixture(context);
    const config = await loadVariantDocsConfig();
    const axis = config.getAxis('chronicle', 'client');
    assert.match(axis.mount.landing.description, /Chronicle client SDK/);
    await writeVariantDocsLanding(root, axis, [{ key: 'csharp', label: 'C#' }]);
    const written = await fs.readFile(path.join(root, axis.mount.route, 'index.md'), 'utf8');
    assert.ok(written.startsWith(`---\ntitle: ${axis.mount.landing.title}\ndescription: ${JSON.stringify(axis.mount.landing.description)}\neditUrl: false\n---`));
    // Without a configured description the front matter is unchanged.
    await writeVariantDocsLanding(path.join(root, 'plain'), { ...axis, mount: { ...axis.mount, landing: { ...axis.mount.landing, description: undefined } } }, [{ key: 'csharp', label: 'C#' }]);
    assert.doesNotMatch(await fs.readFile(path.join(root, 'plain', axis.mount.route, 'index.md'), 'utf8'), /^description:/m);
});

test('each configured client tab links its exact snippet file in the owning repository', { skip: await skipUnlessCheckedOut('chronicle') }, async (context) => {
    const root = await fixture(context);
    const config = await loadVariantDocsConfig();
    const axis = config.getAxis('chronicle', 'client');
    const expanded = await convertFile(
        '<ChronicleClientTabs snippet="get-started/test-event" />\n',
        conversionContext(root, {
            basename: 'shared-page.mdx',
            srcPath: path.join(root, 'shared-page.mdx'),
            product: { key: 'chronicle', src: root },
            variantAxes: [axis],
        })
    );
    const tabs = expanded.split('<TabItem label=').slice(1);
    assert.ok(tabs.length >= 5, `Expected every Chronicle client tab, got ${tabs.length}`);
    for (const tab of tabs) {
        const label = tab.slice(1, tab.indexOf('"', 1));
        const link = tab.match(/\[View (.+) snippet source on GitHub\]\((https:\/\/github\.com\/Cratis\/[^/]+\/blob\/main\/[^)]+)\)\n\n<\/TabItem>/);
        assert.ok(link, `${label} tab has no trailing source link`);
        assert.equal(link[1], label);
        assert.match(link[2], /\/get-started\/test-event\.mdx?$/);
    }
    assert.match(expanded, /\[View C# snippet source on GitHub\]\(https:\/\/github\.com\/Cratis\/Chronicle\/blob\/main\/Documentation\/client-snippets\/get-started\/test-event\.md\)/);
    assert.match(expanded, /\[View Java snippet source on GitHub\]\(https:\/\/github\.com\/Cratis\/Chronicle\.Kotlin\/blob\/main\/Documentation\/client-snippets-java\/get-started\/test-event\.md\)/);
});

test('a missing snippet omits only that tab, while no snippet at all is a hard error', async (context) => {
    const root = await fixture(context);
    const csharp = path.join(root, 'csharp');
    const kotlin = path.join(root, 'kotlin');
    await put(csharp, 'partial.mdx', '<!-- Copyright (c) Cratis. All rights reserved. -->\n<!-- Licensed under the MIT license. -->\n\n```csharp\nstore.Connect();\n```\n');
    await fs.mkdir(kotlin, { recursive: true });
    const ctx = conversionContext(root, {
        basename: 'page.mdx',
        srcPath: path.join(root, 'page.mdx'),
        product: { key: 'chronicle', src: root },
        variantAxes: [variantAxis({
            snippetVariants: [
                { key: 'csharp', label: 'C#', src: csharp },
                { key: 'kotlin', label: 'Kotlin', src: kotlin },
            ],
        })],
    });

    const expanded = await convertFile('<ChronicleClientTabs snippet="partial" />\n', ctx);
    assert.match(expanded, /<TabItem label="C#">/);
    assert.doesNotMatch(expanded, /<TabItem label="Kotlin">/);
    assert.doesNotMatch(expanded, /Copyright|Licensed under the MIT license/);

    await assert.rejects(
        convertFile('<ChronicleClientTabs snippet="nowhere" />\n', ctx),
        /has no matching snippet in any client repo/
    );
});

test('a variant macro can name a subset of the axis, and rejects a variant that does not exist', async (context) => {
    const root = await fixture(context);
    const csharp = path.join(root, 'csharp');
    const kotlin = path.join(root, 'kotlin');
    const java = path.join(root, 'java');
    await put(csharp, 'example.md', '```csharp\nstore.Connect();\n```\n');
    await put(kotlin, 'example.md', '```kotlin\nstore.connect()\n```\n');
    await put(java, 'example.md', '```java\nstore.connect();\n```\n');
    const ctx = conversionContext(root, {
        basename: 'page.mdx',
        srcPath: path.join(root, 'page.mdx'),
        product: { key: 'chronicle', src: root },
        variantAxes: [variantAxis({
            snippetVariants: [
                { key: 'csharp', label: 'C#', src: csharp },
                { key: 'kotlin', label: 'Kotlin', src: kotlin },
                { key: 'java', label: 'Java', src: java },
            ],
        })],
    });

    // The JVM's own pages offer the two JVM languages and not C#, on the axis syncKey
    // so the choice still follows the reader onto the shared pages.
    const subset = await convertFile('<ChronicleClientTabs snippet="example" variants="java,kotlin" />\n', ctx);
    assert.match(subset, /<Tabs syncKey="chronicle-client">/);
    assert.match(subset, /<TabItem label="Kotlin">/);
    assert.match(subset, /<TabItem label="Java">/);
    assert.doesNotMatch(subset, /<TabItem label="C#">/);
    // Axis order wins over the order the author wrote, so tab order is stable site-wide.
    assert.ok(subset.indexOf('label="Kotlin"') < subset.indexOf('label="Java"'));

    const all = await convertFile('<ChronicleClientTabs snippet="example" />\n', ctx);
    assert.match(all, /<TabItem label="C#">/);

    await assert.rejects(
        convertFile('<ChronicleClientTabs snippet="example" variants="kotlin,rust" />\n', ctx),
        (error) => {
            assert.match(error.message, /variant\(s\) that do not exist: rust/);
            assert.match(error.message, /Known variants: csharp, kotlin, java/);
            return true;
        }
    );
});

test('a second product expands two axes independently, each with its own syncKey', async (context) => {
    const root = await fixture(context);
    const backend = path.join(root, 'backend-snippets');
    const frontend = path.join(root, 'frontend-snippets');
    await put(backend, 'connect.md', '```csharp\nvar store = Connect();\n```\n');
    await put(frontend, 'connect.md', '```tsx\nconst store = useStore();\n```\n');

    const axes = [
        variantAxis({
            key: 'language', productKey: 'arc', macro: 'ArcLanguageTabs', syncKey: 'arc-language',
            mount: { route: 'languages', landing: {} },
            snippetVariants: [{ key: 'csharp', label: 'C#', src: backend }],
        }),
        variantAxis({
            key: 'framework', productKey: 'arc', macro: 'ArcFrameworkTabs', syncKey: 'arc-framework',
            mount: { route: 'frameworks', landing: {} },
            snippetVariants: [{ key: 'react', label: 'React', src: frontend }],
        }),
    ];

    const expanded = await convertFile(
        '<ArcLanguageTabs snippet="connect" />\n\n<ArcFrameworkTabs snippet="connect" />\n',
        conversionContext(root, {
            basename: 'page.mdx',
            srcPath: path.join(root, 'page.mdx'),
            product: { key: 'arc', src: root },
            variantAxes: axes,
        })
    );

    // One shared Tabs import, two independently synced tab sets.
    assert.equal(expanded.match(/import \{ Tabs, TabItem \}/g).length, 1);
    assert.match(expanded, /<Tabs syncKey="arc-language">/);
    assert.match(expanded, /<Tabs syncKey="arc-framework">/);
    assert.match(expanded, /<TabItem label="C#">/);
    assert.match(expanded, /<TabItem label="React">/);
    assert.doesNotMatch(expanded, /<ArcLanguageTabs|<ArcFrameworkTabs/);
});

test('the variant manifest loads multiple products and axes and rejects malformed axes', async (context) => {
    const root = await fixture(context);
    const snippets = path.join(root, 'snippets');
    await put(snippets, 'connect.md', 'snippet\n');
    const relativeSnippets = path.relative(webRoot, snippets);
    const axis = (macro, syncKey, route, extraSidebar) => [
        `      ${macro.axisKey}:`,
        `        macro: ${macro.name}`,
        `        syncKey: ${syncKey}`,
        `        mount:`,
        `          route: ${route}`,
        `          landing:`,
        `            title: Title`,
        `            intro: Intro`,
        `            sharedHeading: Shared`,
        `            variantHeading: Variant`,
        `        sidebar:`,
        `          groupLabel: Group`,
        ...extraSidebar,
        `        ratchetLanguages:`,
        `          - name: csharp`,
        `            aliases: [cs]`,
        `        variants:`,
        `          csharp:`,
        `            label: 'C#'`,
        `            snippets:`,
        `              paths: ['${relativeSnippets}']`,
    ].join('\n');

    const manifest = (axes) => [
        'version: 2',
        'products:',
        '  chronicle:',
        '    sharedDocs:',
        `      paths: ['${path.relative(webRoot, root)}']`,
        '    axes:',
        axes,
    ].join('\n');

    const twoAxes = [
        axis({ axisKey: 'language', name: 'ProductLanguageTabs' }, 'product-language', 'languages', ['          injectMode: after-bucket', '          anchorBucket: Start here']),
        axis({ axisKey: 'framework', name: 'ProductFrameworkTabs' }, 'product-framework', 'frameworks', ['          injectMode: into-bucket', '          targetBucket: Frontend']),
    ].join('\n');

    const goodPath = await put(root, 'good.yml', manifest(twoAxes) + '\n');
    const config = await loadVariantDocsConfig({ manifestPath: goodPath });
    assert.deepEqual(config.products.map(({ key }) => key), ['chronicle']);
    assert.deepEqual(config.axesFor('chronicle').map(({ key }) => key), ['language', 'framework']);
    assert.equal(config.getAxis('chronicle', 'framework').sidebar.targetBucket, 'Frontend');
    assert.equal(config.getAxis('chronicle', 'language').ratchetLanguageAliases.get('cs'), 'csharp');
    assert.deepEqual([...config.mountRoutesFor('chronicle')], ['languages', 'frameworks']);
    assert.equal(config.getProduct('arc'), null);

    // Two axes sharing one syncKey would cross-drive each other's Starlight tabs.
    const clashingPath = await put(root, 'clashing.yml', manifest([
        axis({ axisKey: 'language', name: 'ProductLanguageTabs' }, 'shared-key', 'languages', ['          injectMode: after-bucket', '          anchorBucket: Start here']),
        axis({ axisKey: 'framework', name: 'ProductFrameworkTabs' }, 'shared-key', 'frameworks', ['          injectMode: after-bucket', '          anchorBucket: Start here']),
    ].join('\n')) + '\n');
    await assert.rejects(loadVariantDocsConfig({ manifestPath: clashingPath }), /each axis needs its own syncKey/);

    // Axis-level validation is strict: unknown inject modes and missing anchors fail loudly.
    const badModePath = await put(root, 'bad-mode.yml', manifest(
        axis({ axisKey: 'language', name: 'ProductLanguageTabs' }, 'product-language', 'languages', ['          injectMode: sideways'])
    ) + '\n');
    await assert.rejects(loadVariantDocsConfig({ manifestPath: badModePath }), /injectMode must be one of/);

    const missingAnchorPath = await put(root, 'missing-anchor.yml', manifest(
        axis({ axisKey: 'language', name: 'ProductLanguageTabs' }, 'product-language', 'languages', ['          injectMode: after-bucket'])
    ) + '\n');
    await assert.rejects(loadVariantDocsConfig({ manifestPath: missingAnchorPath }), /anchorBucket must be a string/);

    // The prefix is parameterized rather than hard-coded to one product.
    await assert.rejects(
        loadVariantDocsConfig({ manifestPath: badModePath, messagePrefix: 'fixture-docs' }),
        /^Error: \[fixture-docs\]/
    );
});

test('sidebar injection is declarative: after-bucket stays a peer, into-bucket is absorbed', () => {
    const items = [
        { label: 'Start here', collapsed: true, items: [{ label: 'Getting started', slug: 'p/start' }] },
        { label: 'Frontend', collapsed: true, items: [{ label: 'Views', slug: 'p/views' }] },
    ];
    const group = { label: 'Client SDKs', collapsed: true, items: [{ label: 'Overview', slug: 'p/clients' }] };

    const after = applyAfterBucketInjections(items, [
        { axis: { sidebar: { anchorBucket: 'Start here' } }, group },
    ]);
    assert.deepEqual(after.map(({ label }) => label), ['Start here', 'Client SDKs', 'Frontend']);
    // A missing anchor still places the group rather than dropping it.
    assert.equal(applyAfterBucketInjections(items, [{ axis: { sidebar: { anchorBucket: 'Absent' } }, group }])[0].label, 'Client SDKs');
    // No injections must leave the array untouched.
    assert.equal(applyAfterBucketInjections(items, []), items);

    const buckets = [
        { label: 'Start here', sections: ['Getting started'] },
        { label: 'Frontend', sections: ['Views'] },
    ];
    const frameworks = { label: 'Frameworks', collapsed: true, items: [{ label: 'Overview', slug: 'p/frameworks' }] };
    const injections = [{ axis: { sidebar: { injectMode: 'into-bucket', targetBucket: 'Frontend' } }, group: frameworks }];
    const augmented = bucketsWithInjectedSections(buckets, injections);
    assert.deepEqual(augmented[1].sections, ['Views', 'Frameworks']);
    assert.deepEqual(buckets[1].sections, ['Views'], 'the product bucket definition must not be mutated');

    const bucketed = applyBuckets(
        [frameworks, { label: 'Getting started', slug: 'p/start' }, { label: 'Views', slug: 'p/views' }],
        augmented
    );
    assert.deepEqual(
        bucketed.find(({ label }) => label === 'Frontend').items.map(({ label }) => label),
        ['Views', 'Frameworks']
    );
    assert.equal(bucketsWithInjectedSections(buckets, []), buckets);
});

test('toc conversion retains href-plus-items landings and resolves parent targets', async (context) => {
    const root = await fixture(context);
    const slugs = new Set([
        'chronicle/reducers/filtering',
        'chronicle/events/filtering/by-tag',
    ]);
    const item = await entryToItem({
        name: 'Filtering',
        href: 'filtering.mdx',
        items: [{ name: 'By tag', href: '../events/filtering/by-tag.mdx' }],
    }, root, 'chronicle/reducers', slugs);
    assert.deepEqual(item, {
        label: 'Filtering',
        collapsed: true,
        items: [
            { label: 'Overview', slug: 'chronicle/reducers/filtering' },
            { label: 'By tag', slug: 'chronicle/events/filtering/by-tag' },
        ],
    });
    await assert.rejects(
        entryToItem({ name: 'Escape', href: '../../../outside.md' }, root, 'chronicle/reducers', slugs),
        /escapes the chronicle documentation root/
    );
});

test('toc conversion fails fast for malformed or ambiguous structures', async (context) => {
    const root = await fixture(context);
    await put(root, 'toc.yml', 'name: not-an-array\n');
    await assert.rejects(tocToSidebar(root, 'fixture', new Set()), /must contain a top-level array/);
    await assert.rejects(
        entryToItem({ name: 'Ambiguous group', href: 'nested/toc.yml', items: [] }, root, 'fixture', new Set()),
        /cannot combine a toc\.yml href with inline items/
    );
    // A missing generated product is normal during a targeted local sync, so
    // unresolved page leaves retain the established drop behavior.
    assert.equal(await entryToItem({ name: 'Missing leaf', href: 'missing.md' }, root, 'fixture', new Set()), null);
});

test('site syntax lint rejects Markdown imports and unknown asides outside fences', () => {
    const root = '/generated';
    const markdown = [
        "import { Tabs } from '@astrojs/starlight/components';",
        '',
        ':::warning',
        'Not a supported Starlight aside.',
        ':::',
    ].join('\n');
    assert.deepEqual(
        findSiteSyntaxErrors(path.join(root, 'bad.md'), markdown, root).map(({ kind }) => kind),
        ['starlight-import', 'aside-variant']
    );
    assert.deepEqual(findSiteSyntaxErrors(path.join(root, 'valid.mdx'), ':::note[Heads up]\nText\n:::\n', root), []);

    const fenced = [
        '````mdx',
        "import { Tabs } from '@astrojs/starlight/components';",
        ':::warning',
        '```',
        '````',
        '~~~md',
        ':::unknown',
        '~~~',
    ].join('\n');
    assert.deepEqual(findSiteSyntaxErrors(path.join(root, 'example.md'), fenced, root), []);
});

test('DocFX leftover lint flags real xref links and alerts but not syntax named in inline code', () => {
    for (const leftover of [
        'See [IEventLog](xref:Cratis.Chronicle.EventSequences.IEventLog).',
        'See <xref:Cratis.Chronicle.EventSequences.IEventLog>.',
        'See [`IEventLog`](xref:Cratis.Chronicle.EventSequences.IEventLog).',
        '[!INCLUDE [shared](../shared.md)]',
        '> [!NOTE]',
    ]) {
        assert.equal(hasDocfxLeftover(leftover), true, leftover);
    }

    for (const mention of [
        '- **AI**: The documentation rules state that DocFX `xref:` symbol links are not supported: the site converts them to plain text',
        'Replace `[!INCLUDE]` and `> [!NOTE]` with Starlight equivalents.',
        'Use a normal link, not `<xref:Some.Type>`.',
    ]) {
        assert.equal(hasDocfxLeftover(mention), false, mention);
    }
});

test('link conversion normalizes table padding after rewrite, never the source file', async (context) => {
    const root = await fixture(context);
    const source = '# Table\n\n| Page            | Value |\n| :-------------- | ----: |\n| [Go](./Next.md) |  two  spaces |\n';
    const file = await put(root, 'index.md', source);
    const converted = await convertFile(await fs.readFile(file, 'utf8'), conversionContext(root));
    assert.match(converted, /\[Go\]\(\/fixture\/next\/\)/);
    const rows = converted.split('\n').filter((line) => line.startsWith('|'));
    assert.deepEqual(rows, ['| Page | Value |', '| :--- | ---: |', '| [Go](/fixture/next/) | two  spaces |']);
    assert.ok(rows[2].includes('two  spaces'));
    assert.equal(normalizeMarkdownTables(converted), converted);
    assert.equal(await fs.readFile(file, 'utf8'), source);
});

test('table normalization preserves escaped pipes, code spans, alignment and cell interiors', () => {
    const source = '| Left| Center |Right|\n|:---|:---:|---:|\n|a\\|b|`` a|`b ``|two  spaces|\n|`a|b`|x\\\\|` c `|\n';
    const output = normalizeMarkdownTables(source);
    for (const content of ['a\\|b', '`` a|`b ``', 'two  spaces', '`a|b`', 'x\\\\', '` c `']) assert.ok(output.includes(content), content);
    const rows = output.trimEnd().split('\n');
    assert.equal(rows[1], '| :--- | :---: | ---: |');
    assert.equal(normalizeMarkdownTables(output), output);
    assert.equal(normalizeMarkdownTables('Name|Value\n---|---\na|b\n'), '| Name | Value |\n| --- | --- |\n| a | b |\n');
});

test('compact tables preserve wide characters, emoji, and combining characters without width guesses', () => {
    const source = '| Host             | Required |\n| ---------------- | -------: |\n| ａdmin。example   | ✅       |\n| mu\u0308nchen.example | —        |\n';
    const expected = '| Host | Required |\n| --- | ---: |\n| ａdmin。example | ✅ |\n| mu\u0308nchen.example | — |\n';
    assert.equal(normalizeMarkdownTables(source), expected);
    assert.equal(normalizeMarkdownTables(expected), expected);
});

test('compact empty cells share one padding space without changing their meaning', () => {
    const source = '|   | Heading |   |\n| --- | --- | --- |\n| value |    |   |\n';
    const expected = '| | Heading | |\n| --- | --- | --- |\n| value | | |\n';
    assert.equal(normalizeMarkdownTables(source), expected);
    assert.equal(normalizeMarkdownTables(expected), expected);
});

test('fenced and indented table examples and non-table pipe text remain byte-identical', () => {
    const table = '|a|b|\n|---|---|\n|x|y|\n';
    for (const example of [
        '````markdown\n```\n' + table + '```\n````\n',
        '  ~~~~markdown\n~~~\n' + table + '~~~~\n',
        table.split('\n').map((line) => line ? `    ${line}` : '').join('\n'),
        table.split('\n').map((line) => line ? `\t${line}` : '').join('\n'),
        'Pipe | prose\nNot a delimiter\n',
        '| a | b |\n| --- |\n',
    ]) assert.equal(normalizeMarkdownTables(example), example);
    for (const following of ['```markdown | example\n' + table + '```\n', '# Heading | with a pipe\n', '- List | item\n']) {
        assert.equal(normalizeMarkdownTables(table + following), normalizeMarkdownTables(table) + following);
    }
    const windows = table.replaceAll('\n', '\r\n');
    assert.ok(!normalizeMarkdownTables(windows).replaceAll('\r\n', '').includes('\n'));
});

test('external checker explicitly limits lychee to HTTP(S), leaving internal checker separate', () => {
    const runner = stubRunner([success, success]);
    assert.equal(checkExternalLinks({ ...runner, exists: () => true }), 0);
    assert.equal(runner.calls[1][0], 'lychee');
    assert.deepEqual(runner.calls[1][1], externalLinkArguments);
    assert.deepEqual(externalLinkArguments.slice(4, 11), ['--root-dir', 'dist', '--scheme', 'http', '--scheme', 'https', '--']);
});

test('Vale missing is optional, but probe/sync/config errors and termination are not advice', () => {
    const missing = stubRunner([{ error: { code: 'ENOENT' } }]);
    assert.equal(lintProse(missing), 0);
    assert.match(missing.messages[0], /not installed/);
    for (const results of [
        [{ status: 1 }],
        [success, { status: 1 }],
        [success, success, { status: 2 }],
        [success, success, { status: null, signal: 'SIGTERM' }],
        [success, success, { status: null, error: { code: 'EACCES', message: 'Permission denied' } }],
    ]) {
        const runner = stubRunner(results);
        assert.equal(lintProse(runner), 1);
        assert.equal(runner.calls.length, results.length);
        assert.ok(runner.messages.some((message) => message.includes('failed')));
        assert.ok(runner.messages.every((message) => !message.includes('advisory')));
    }
    const advisory = stubRunner([success, success, success]);
    assert.equal(lintProse(advisory), 0);
    assert.equal(advisory.calls[2][1][0], '--no-exit');
    assert.match(advisory.messages[0], /advisory/);
});

const valeAvailable = spawnSync('vale', ['--version'], { stdio: 'ignore' }).status === 0;
const lycheeAvailable = spawnSync('lychee', ['--version'], { stdio: 'ignore' }).status === 0;

test('installed Vale distinguishes genuine error-level prose alerts from configuration failure without network', { skip: !valeAvailable }, async (context) => {
    const root = await fixture(context);
    await put(root, '.vale.ini', 'StylesPath = styles\nMinAlertLevel = suggestion\nVocab = Cratis\n[*.md]\nBasedOnStyles = Vale, Fixture\n');
    await put(root, 'styles/Fixture/Alert.yml', "extends: existence\nmessage: 'Fixture prose alert.'\nlevel: error\ntokens:\n  - deliberatealert\n");
    await put(root, 'styles/config/vocabularies/Cratis/accept.txt', await fs.readFile(path.join(webRoot, '.vale/styles/config/vocabularies/Cratis/accept.txt')));
    await put(root, 'page.md', 'Cratis deliberatealert\n');
    const run = (args) => spawnSync('vale', ['--no-global', ...args, 'page.md'], { cwd: root, encoding: 'utf8', timeout: 10000 });
    const normal = run(['--output=JSON']);
    assert.equal(normal.status, 1, normal.stderr);
    const advisory = run(['--no-exit', '--output=JSON']);
    assert.equal(advisory.status, 0, advisory.stderr);
    const alerts = Object.values(JSON.parse(advisory.stdout)).flat();
    assert.ok(alerts.some((alert) => alert.Check === 'Fixture.Alert'));
    assert.ok(alerts.every((alert) => alert.Match !== 'Cratis'), 'modern vocabulary must be loaded');
    await put(root, '.vale.ini', 'StylesPath = missing\n[*.md]\nBasedOnStyles = MissingStyle\n');
    const invalid = run(['--no-exit']);
    assert.notEqual(invalid.status, 0, 'configuration errors must not be made advisory by --no-exit');
});

test('installed lychee extraction selects only HTTP(S) and never checks the network', { skip: !lycheeAvailable }, async (context) => {
    const root = await fixture(context);
    await put(root, '.lychee.toml', 'max_retries = 0\n');
    await put(root, 'dist/index.html', '<h1>Fixture site</h1>');
    await put(root, 'page.md', '[HTTP](http://cratis.io/one)\n[HTTPS](https://cratis.io/two)\n[Relative](missing.md)\n[Internal](/missing/)\n[Anchor](#missing)\n[File](file:///not-present.md)\n[Mail](mailto:docs@cratis.io)\n');
    const argumentsBeforeInputs = externalLinkArguments.slice(0, externalLinkArguments.indexOf('--'));
    const result = spawnSync('lychee', [...argumentsBeforeInputs, '--hidden', '--dump', '--', 'page.md'], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/).sort(), ['http://cratis.io/one', 'https://cratis.io/two']);
});

test('installed lychee filters local links after root resolution without spurious errors', { skip: !lycheeAvailable }, async (context) => {
    const root = await fixture(context);
    await put(root, '.lychee.toml', 'max_retries = 0\n');
    await put(root, 'dist/index.html', '<h1>Fixture site</h1>');
    // .invalid is excluded by Lychee without a network request; local links must
    // likewise be filtered rather than reported as missing-root/file errors.
    await put(root, 'page.md', '[External](https://example.invalid/)\n[Root](/missing/)\n[Relative](missing.md)\n[Fragment](#missing)\n');
    const argumentsBeforeInputs = externalLinkArguments.slice(0, externalLinkArguments.indexOf('--'));
    const result = spawnSync('lychee', [...argumentsBeforeInputs, '--hidden', '--', 'page.md'], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /Cannot resolve root-relative|File not found/);
});

test('external checking requires the built root rather than treating missing setup as advice', async (context) => {
    const root = await fixture(context);
    const runner = stubRunner([success]);
    assert.equal(checkExternalLinks({ ...runner, cwd: root }), 1);
    assert.equal(runner.calls.length, 1);
    assert.match(runner.messages[0], /Built-site root is missing/);
});

// A registered variant that has no snippet for a macro loses its tab, and the
// page then reads as though that language never supported the thing. Coverage
// is deliberately uneven on some axes, so this is reported per axis.
test('a missing variant snippet is reported only when the axis asks for it', async (context) => {
    const root = await fixture(context);
    const snippets = path.join(root, 'snippets');
    await put(snippets, 'example.md', '```csharp\nvar x = 1;\n```\n');

    const variants = [
        { key: 'csharp', label: 'C#', src: snippets },
        { key: 'kotlin', label: 'Kotlin', src: path.join(root, 'absent') },
    ];
    const render = (axis) => convertFile(
        '<ChronicleClientTabs snippet="example" />\n',
        conversionContext(root, {
            product: { key: 'chronicle', src: root },
            variantAxes: [axis],
            basename: 'shared-page.mdx',
            srcPath: path.join(root, 'shared-page.mdx'),
        })
    );

    const warnings = [];
    const warn = console.warn;
    console.warn = (message) => warnings.push(message);
    try {
        const quiet = await render(variantAxis({ snippetVariants: variants }));
        assert.match(quiet, /<TabItem label="C#">/);
        assert.doesNotMatch(quiet, /<TabItem label="Kotlin">/);
        assert.equal(warnings.length, 0, 'an axis that has not opted in stays quiet');

        await render(variantAxis({ snippetVariants: variants, warnOnMissingSnippet: true }));
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /no Kotlin version/);
        assert.match(warnings[0], /example/);
    } finally {
        console.warn = warn;
    }
});

test('a partial Arc build keeps its only mounted language grouped under Backend', async (context) => {
    const root = await fixture(context);
    await put(root, 'Arc.Python/Documentation/index.md', '# Arc for Python\n');

    // Resolve checkouts in a fresh process without per-repo overrides that
    // could bring other mounted variants into the fixture.
    const env = {
        ...process.env,
        CRATIS_REPOS_ROOT: root,
        CRATIS_REPO_ARC_ELIXIR: '',
        CRATIS_REPO_ARC_KOTLIN: '',
        CRATIS_REPO_ARC_TYPESCRIPT: '',
    };
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { PRODUCTS, applyBuckets, bucketsWithInjectedSections, variantSidebarInjections } from './scripts/sync-content.mjs';
        const arc = PRODUCTS.find(({ key }) => key === 'arc');
        const { before } = await variantSidebarInjections(arc);
        const overview = { label: 'Backend overview', slug: 'arc/backend' };
        const sidebar = applyBuckets([overview, ...before.map(({ group }) => group)], bucketsWithInjectedSections(arc.buckets, before));
        console.log(JSON.stringify(sidebar.find(({ label }) => label === 'Backend').items));
    `], { cwd: webRoot, env, encoding: 'utf8' });

    assert.equal(result.status, 0, result.stderr);
    const [overview, python, ...others] = JSON.parse(result.stdout);
    assert.equal(overview.slug, 'arc/backend');
    assert.equal(python?.label, 'Python');
    assert.deepEqual(others, []);
});

// Arc puts each language directly under Backend rather than wrapping the
// languages. No group should contain another group with the same label.
test('the Arc backend group does not nest a group inside its own group', { skip: await skipUnlessCheckedOut('arc') }, async () => {
    const arc = PRODUCTS.find((product) => product.key === 'arc');
    assert.ok(arc, 'the arc product must be configured for this to mean anything');

    const { before, after } = await variantSidebarInjections(arc);
    const injections = [...before, ...after];

    // Non-vacuity: this asserts a shape, so an empty set would pass for free.
    // Arc's backend axis is hoisted: there is no wrapping "other backends" group, and
    // each mounted implementation it finds checked out (Kotlin and Java, TypeScript,
    // Elixir, Python) is its own peer group in the Backend bucket, beside C#.
    assert.ok(injections.length >= 1, 'expected at least one injected Arc backend language');
    assert.ok(injections.every(({ group }) => group.label !== 'Other backend implementations'),
        'backend languages must not be wrapped in an "Other backend implementations" group');

    for (const { group } of injections) {
    const nestedWithSameLabel = (group.items ?? []).filter(
        (item) => item.items && item.label === group.label);
    assert.deepEqual(nestedWithSameLabel, [],
        `"${group.label}" contains a group of the same name`);
    // Outside a full sync there are no valid slugs, so the variant's toc
    // collapses to an autogenerate stub. That is enough to tell hoisted from
    // nested: nested would put that stub inside a same-named group.
    assert.ok((group.items ?? []).length >= 1, 'the variant contributed nothing at all');
    }
});
