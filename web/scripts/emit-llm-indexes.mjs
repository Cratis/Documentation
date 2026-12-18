// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

// Build product and area indexes over published HTML routes. Full-text sets
// are rendered by starlight-llms-txt from the same Astro content collection.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { PRODUCTS } from './sync-content.mjs';
import { LLM_SETS, llmSetSlug } from './llm-sets.mjs';
import { citeRenderedSet, withoutSnippetSourceLinks } from './llm-set-sources.mjs';
import { abridgedExport, compactFullText, isCuratedPage, isLogPage, pageSummary, sizeWarnings, withoutPageMarkers } from './llm-bulk.mjs';
import { loadQuickCards, withExportSizes } from './llm-quick.mjs';
import { aiRootFor, templatesRootFor } from './repos-root.mjs';
import { fullTextExports, isBundledExport, pageSection } from './llm-family-exports.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = 'https://www.cratis.io';
const maxSetBytes = 600_000; // Roughly 150k tokens; point larger areas at individual pages.

async function exists(file) {
    try {
        await fs.access(file);
        return true;
    } catch {
        return false;
    }
}

async function* markdownFiles(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        // Astro's docs loader excludes dot-prefixed files and directories.
        // Contributing sources can include editor commands beside public pages.
        if (entry.name.startsWith('.')) continue;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) yield* markdownFiles(file);
        else if (entry.isFile() && !entry.name.startsWith('_') && /\.mdx?$/.test(file)) yield file;
    }
}

function mirrorSlug(docsRoot, file) {
    return path.relative(docsRoot, file).replace(/\\/g, '/')
        .replace(/\.mdx?$/, '')
        .replace(/(^|\/)index$/i, '$1')
        .split('/')
        .map(segment => segment.toLowerCase().replace(/[^a-z0-9_-]+/g, ''))
        .filter(Boolean).join('/');
}

function titleOf(content, fallback) {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
    const metadata = frontmatter && yaml.load(frontmatter[1]);
    const title = metadata?.hero?.title || metadata?.title;
    return typeof title === 'string' && title.trim() ? title.trim() : fallback;
}

function frontmatterOf(content) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
    return { data: (match && yaml.load(match[1])) || {}, body: match ? content.slice(match[0].length) : content };
}

// Every published page, for full-text exports and curated summaries.
async function publishedPages(docsRoot) {
    const pages = [];
    for await (const file of markdownFiles(docsRoot)) {
        const slug = mirrorSlug(docsRoot, file);
        const { data, body } = frontmatterOf(await fs.readFile(file, 'utf8'));
        if (data.draft === true) continue;
        const title = data.hero?.title || data.title;
        pages.push({
            slug, title: typeof title === 'string' && title.trim() ? title.trim() : slug.split('/').at(-1).replace(/-/g, ' '),
            url: `${site}/${slug}${slug ? '/' : ''}`, excluded: isLogPage(slug),
            description: pageSummary(data, body, file),
        });
    }
    return pages.sort((a, b) => a.slug.localeCompare(b.slug));
}

function link(label, route) {
    return `- [${label.replace(/\s+/g, ' ').replace(/[\\\[\]]/g, '\\$&')}](${site}${route})`;
}

export async function emitLlmIndexes(dist, products = PRODUCTS, sets = LLM_SETS, docsRoot = path.resolve(here, '../src/content/docs'), quickCards = []) {
    const fullSets = new Map();
    for (const set of sets) {
        const prefix = `${set.product}/${set.area}`;
        if (set.paths?.length !== 2 || !set.paths.includes(prefix) || !set.paths.includes(`${prefix}/**`)) {
            throw new Error(`Documentation set spans pages outside its area index: ${set.label}`);
        }
        const route = `/_llms-txt/${llmSetSlug(set.label)}.txt`;
        const file = path.join(dist, route.slice(1));
        if (!await exists(file)) throw new Error(`Missing rendered documentation set: ${route}`);
        const size = (await fs.stat(file)).size;
        if (size < 200 || size > maxSetBytes) throw new Error(`Documentation set ${route} has ${size} bytes (expected 200–${maxSetBytes})`);
        fullSets.set(`${set.product}/${set.area}`, route);
    }

    const output = new Map();
    const selectedPages = new Map(sets.map(set => [set, []]));
    const productLinks = [];
    const productDownloads = [];
    let indexedPages = 0;
    const seenRoutes = new Set();
    for (const { key, label, src } of products) {
        const directory = path.join(docsRoot, key);
        if ((src && !await exists(src)) || !await exists(directory)) {
            if (['chronicle', 'arc', 'components'].includes(key)) throw new Error(`Missing required product in build: ${key}`);
            console.warn(`[postbuild] skipping ${key}: source or synchronized pages unavailable`);
            continue; // Never advertise an optional product left stale by a partial sync.
        }
        // A product nested inside this one's folder (e.g. fundamentals/go) is
        // indexed as its own product, so its pages are not repeated here.
        const nested = products.filter(product => product.key.startsWith(`${key}/`))
            .map(product => path.join(docsRoot, product.key) + path.sep);
        const pages = [];
        for await (const file of markdownFiles(directory)) {
            if (!nested.some(prefix => file.startsWith(prefix))) pages.push(file);
        }
        if (!pages.length) throw new Error(`Empty product documentation: ${key}`);
        const areas = new Map();
        for (const file of pages) {
            const relative = path.relative(docsRoot, file).replace(/\\/g, '/');
            const slug = mirrorSlug(docsRoot, file);
            const route = `/${slug}/`;
            if (seenRoutes.has(route)) throw new Error(`Duplicate published page route: ${route}`);
            seenRoutes.add(route);
            if (!await exists(path.join(dist, `${slug}.md`))) throw new Error(`Missing Markdown mirror for ${relative}: ${route}`);
            if (!await exists(path.join(dist, slug, 'index.html'))) throw new Error(`Missing HTML for ${relative}: ${route}`);
            const area = slug.slice(key.length).replace(/^\//, '').split('/')[0] || '';
            const fallback = slug.split('/').at(-1).replace(/-/g, ' ');
            const page = { title: titleOf(await fs.readFile(file, 'utf8'), fallback), route };
            for (const set of sets) {
                const prefix = `${set.product}/${set.area}`;
                if (slug === prefix || slug.startsWith(`${prefix}/`)) {
                    selectedPages.get(set).push({ title: page.title, url: `${site}${route}` });
                }
            }
            if (!areas.has(area)) areas.set(area, []);
            areas.get(area).push(page);
            indexedPages++;
        }
        const productRoute = `/${key}/llms.txt`;
        const overview = [`# ${label} documentation`, '', `> Choose a focused area or a page. HTML is canonical; the linked full-text sets contain rendered Markdown.`, ''];
        const entryArea = ['get-started', 'getting-started', 'tutorial'].find(area => areas.has(area));
        const entryPage = entryArea && areas.get(entryArea).find(page => page.route === `/${key}/${entryArea}/`);
        for (const card of quickCards.filter(item => item.products.includes(key))) overview.push('## Quick card', '', link(card.label, card.route), '');
        if (entryPage) overview.push('## Start here', '', link(entryPage.title, entryPage.route), '');
        const roots = areas.get('') ?? [];
        if (roots.length) overview.push('## Overview', '', ...roots.sort((a, b) => a.route.localeCompare(b.route)).map(page => link(page.title, page.route)), '');
        for (const [area, pages] of [...areas].filter(([name]) => name).sort(([a], [b]) => a.localeCompare(b))) {
            const areaRoute = `/${key}/${area}/llms.txt`;
            const setRoute = fullSets.get(`${key}/${area}`);
            if (pages.length === 1 && !setRoute) {
                overview.push(link(pages[0].title, pages[0].route), '');
                continue;
            }
            const heading = area.replace(/-/g, ' ').replace(/^./, character => character.toUpperCase());
            overview.push(`## ${heading}`, '', `${link(`${heading} pages (${pages.length})`, areaRoute)}${setRoute ? `\n${link(`${heading} rendered full text`, setRoute)}` : ''}`, '');
            const areaIndex = [`# ${label}: ${heading}`, '', `> Pages in this area; open only those needed for your task.`, ''];
            if (setRoute) areaIndex.push(link('Rendered full text for this area', setRoute), '');
            areaIndex.push(...pages.sort((a, b) => a.route.localeCompare(b.route)).map(page => link(page.title, page.route)), '');
            output.set(areaRoute, areaIndex.join('\n'));
        }
        output.set(productRoute, overview.join('\n'));
        productLinks.push(`${link(`${label} documentation`, productRoute)}: Overview, guides and reference for ${label}.`);
        productDownloads.push(`${link(`${label} full text`, `/${key}/llms-full.txt`)}: Readable Markdown for ${label}, with canonical page URLs.`);
    }
    if (!productLinks.length || !indexedPages) throw new Error('No product pages indexed');
    const areaIndexes = output.size - productLinks.length;
    for (const set of sets) {
        if (!output.has(`/${set.product}/${set.area}/llms.txt`)) throw new Error(`Set without a published area index: ${set.label}`);
        const route = fullSets.get(`${set.product}/${set.area}`);
        const content = await fs.readFile(path.join(dist, route.slice(1)), 'utf8');
        output.set(route, citeRenderedSet(withoutSnippetSourceLinks(withoutPageMarkers(content)), selectedPages.get(set), set.label));
    }
    // Platform and family full text share the root exclusions; product downloads keep
    // contributor workflows and ledgers. Small exports remain curated starting points.
    const allPages = await publishedPages(docsRoot);
    const documented = allPages.filter(page => !page.excluded && page.slug !== '404' && !/^api(?:\/|$)/.test(page.slug));
    // The most specific product owns a page (fundamentals/go before fundamentals).
    const productOf = (page) => products.filter(product => page.slug === product.key || page.slug.startsWith(`${product.key}/`))
        .sort((a, b) => b.key.length - a.key.length)[0];
    const groups = new Map();
    for (const page of documented) {
        const key = productOf(page)?.key ?? '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(page);
    }
    const labelOf = (key) => products.find(product => product.key === key)?.label ?? 'Cratis stack';
    const orderedGroups = [...groups].sort(([a], [b]) => (a === '') === (b === '') ? a.localeCompare(b) : a === '' ? -1 : 1)
        .map(([key, pages]) => ({ key, label: labelOf(key), pages }));
    const curatedGroups = orderedGroups.map(group => ({ ...group, pages: group.pages.filter(page => isCuratedPage(page.slug, group.key)) }));
    output.set('/llms-small.txt', abridgedExport('Cratis documentation (abridged)', curatedGroups));
    const emittedGroups = products.flatMap(product => output.has(`/${product.key}/llms.txt`) ? orderedGroups.filter(group => group.key === product.key) : []);
    const { files, links: familyLinks } = await fullTextExports([{ key: '', pages: groups.get('') ?? [] }, ...emittedGroups], async (page) => {
        const mirror = await fs.readFile(path.join(dist, page.slug ? `${page.slug}.md` : 'index.md'), 'utf8');
        return pageSection(page, frontmatterOf(mirror).body);
    }, link);
    for (const [route, content] of files) output.set(route, compactFullText(isBundledExport(route) ? withoutSnippetSourceLinks(content) : content));
    for (const { key, label, pages } of emittedGroups) {
        const curated = pages.filter(page => isCuratedPage(page.slug, key));
        output.set(`/${key}/llms-small.txt`, abridgedExport(`${label} documentation (abridged)`, [{ label, pages: curated }]));
        const overview = output.get(`/${key}/llms.txt`);
        output.set(`/${key}/llms.txt`, `${overview.trimEnd()}\n\n## Downloads\n\n${link(`${label} curated starting points`, `/${key}/llms-small.txt`)}\n${link(`${label} full text`, `/${key}/llms-full.txt`)}\n`);
    }
    const root = path.join(dist, 'llms.txt');
    if (!await exists(root)) throw new Error('Missing site-wide llms.txt');
    const original = (await fs.readFile(root, 'utf8'))
        .replace(/\n## Product documentation\n[\s\S]*?(?=\n## Documentation Sets\n)/, '');
    if (!original.includes('## Documentation Sets\n')) throw new Error('Missing documentation sets in site-wide llms.txt');
    if (quickCards.length) {
        if (!await exists(path.join(dist, 'ai', 'index.html'))) throw new Error('Missing cross-product guide: /ai/');
        for (const card of quickCards) output.set(card.route, card.text);
    }
    const quickSection = quickCards.length ? [
        '## Quick cards', '',
        'Start here before writing code: one worked, CI-checked example per route, far smaller than the full-text downloads.', '',
        ...quickCards.map(card => `${link(card.label, card.route)}: ${card.notes}`), '',
    ].join('\n') : '';
    const introduction = [
        '## Product documentation', '',
        'Choose a product and then a task area. The root full text is the platform export; family downloads are bulk archives, not the best default context for one question.', '',
        ...productLinks, ...productDownloads, '',
        '## Product family downloads', '',
        'Readable Markdown for related products, with canonical page URLs and the same exclusions as the platform export.', '',
        ...familyLinks, '',
        '## Cross-product starting points', '',
        link('Cratis stack', '/cratis-stack/'),
        link('Build a full-stack feature', '/build-a-full-app/'),
        link('Samples', '/samples/'),
    ].join('\n');
    for (const route of ['/cratis-stack/', '/build-a-full-app/', '/samples/']) {
        if (!await exists(path.join(dist, route.slice(1), 'index.html'))) throw new Error(`Missing cross-product guide: ${route}`);
    }
    let rootIndex = original.replace(/\n## Quick cards\n[\s\S]*?(?=\n## )/, '')
        .replace('## Documentation Sets\n', `${introduction}\n\n## Documentation Sets\n`);
    if (quickSection) rootIndex = rootIndex.replace(/\n## /, `\n${quickSection}\n## `);
    for (const [route, content] of output) output.set(route, `${content.trimEnd()}\n`);
    const sizes = new Map([...output].map(([route, content]) => [route, Buffer.byteLength(content)]));
    for (const route of ['/llms-full.txt', '/llms-small.txt', ...[...files.keys()].filter(route => route.startsWith('/families/')), ...quickCards.map(card => card.route)]) {
        if (sizes.has(route)) console.log(`[postbuild] ${route}: ${sizes.get(route)} bytes`);
    }
    for (const warning of sizeWarnings(sizes)) console.warn(warning);
    for (const route of [...output.keys()].filter(route => route.endsWith('/llms.txt'))) output.set(route, withExportSizes(output.get(route), sizes));
    for (const [route, content] of output) {
        const file = path.join(dist, route.slice(1));
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, content);
    }
    await fs.writeFile(root, withExportSizes(rootIndex, sizes));
    console.log(`[postbuild] indexed ${indexedPages} product pages in ${productLinks.length} products and ${areaIndexes} areas; ${sets.length} bounded rendered sets`);
    return { indexedPages, products: productLinks.length, areas: areaIndexes };
}

if (process.argv[1] && await fs.realpath(process.argv[1]) === await fs.realpath(fileURLToPath(import.meta.url))) {
    const webRoot = path.resolve(here, '..');
    const quickCards = await loadQuickCards({ aiRoot: aiRootFor(webRoot), templatesRoot: templatesRootFor(webRoot), strict: process.env.CI === 'true' });
    await emitLlmIndexes(path.resolve(here, '../dist'), PRODUCTS, LLM_SETS, undefined, quickCards);
}
