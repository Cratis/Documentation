// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

// One agent quick card per route. The worked examples are copied verbatim from the
// Cratis/AI route cards, which Cratis/AI CI compiles; only the wrapper is generated here.
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const site = 'https://www.cratis.io';

export const QUICK_CARDS = [
    {
        route: '/llms-quick.txt',
        label: 'C# + React application: Arc, Chronicle, Components',
        notes: 'One slice from command to React page, versions and local services.',
        products: ['arc', 'chronicle', 'components'],
        source: '.cratis/ai/skills/cratis-platform-deliver-slice/references/csharp-application-route.md',
        drop: ['Leave this card'],
        versions: ['Arc', 'Chronicle', 'Components', 'Fundamentals', 'Specifications', 'Templates'],
        services: true,
        verifiedBy: 'Cratis/AI CI builds this slice with `dotnet build -warnaserror`, runs its specification and type-checks the React page against the versions below.',
    },
    {
        route: '/screenplay/llms-quick.txt',
        label: 'Model-only: Screenplay to Stage',
        notes: 'One Screenplay model from slices to a Stage sandbox run.',
        products: ['screenplay', 'stage'],
        source: '.cratis/ai/skills/cratis-modeling-design-event-model/references/model-only-route.md',
        drop: ['Go deeper only when needed'],
        versions: ['Screenplay', 'Cratis CLI'],
        services: false,
        verifiedBy: 'Cratis/AI CI compiles this model with the pinned Screenplay tool (`--warnaserror`) and runs its specifications.',
    },
];

const COMPATIBILITY = 'Documentation/compatibility.md';
const COMPOSE = 'Templates/Cratis/docker-compose.yml';
const APPSETTINGS = 'Templates/Cratis/appsettings.json';

function link(label, route) {
    return `- [${label.replace(/\s+/g, ' ').replace(/[\\[\]]/g, '\\$&')}](${site}${route})`;
}

function sections(lines, heading) {
    const start = lines.findIndex(line => line === `## ${heading}`);
    if (start < 0) throw new Error(`Quick card source has no "## ${heading}" section`);
    let end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
    if (end < 0) end = lines.length;
    return [start, end];
}

/** Strip the corpus-only wrapper (H1, contents list, skill-routing sections) and keep the example verbatim. */
export function quickCardBody(markdown, drop = []) {
    let lines = markdown.replace(/\r\n/g, '\n').split('\n');
    if (lines[0]?.startsWith('# ')) lines = lines.slice(1);
    const [contentsStart] = sections(lines, 'Contents');
    let index = contentsStart + 1;
    while (index < lines.length && (lines[index].startsWith('- ') || lines[index].trim() === '')) index++;
    lines = [...lines.slice(0, contentsStart), ...lines.slice(index)];
    for (const heading of drop) {
        const [start, end] = sections(lines, heading);
        lines = [...lines.slice(0, start), ...lines.slice(end)];
    }
    const body = lines.join('\n').trim();
    if (!/^```/m.test(body)) throw new Error('Quick card source has no fenced code block');
    for (const [, target] of body.matchAll(/\]\(([^)\s]+)/g)) {
        if (!/^https?:\/\//.test(target)) throw new Error(`Quick card source has a non-absolute link: ${target}`);
    }
    return body;
}

/** The product rows the example was checked against, copied verbatim from the compatibility table. */
export function compatibilityRows(markdown, names) {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const rows = names.map(name => {
        const row = lines.find(line => new RegExp(`^\\| ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\| \\d+\\.\\d+\\.\\d+ \\|`).test(line));
        if (!row) throw new Error(`Compatibility table has no row for ${name}`);
        return row;
    });
    return ['| Product | Release | Packages |', '| --- | --- | --- |', ...rows].join('\n');
}

/** Local services, read from the template files the CLI scaffolds so they cannot drift. */
export function templateServices(compose, appsettings) {
    const image = /image:\s*(cratis\/chronicle:\S+)/.exec(compose)?.[1];
    if (!image) throw new Error('Template docker-compose.yml has no cratis/chronicle image');
    for (const port of ['127.0.0.1:35000:35000', '127.0.0.1:27017:27017']) {
        if (!compose.includes(port)) throw new Error(`Template docker-compose.yml does not publish ${port}`);
    }
    const connectionString = /"ConnectionString":\s*"(chronicle:\/\/[^"]+)"/.exec(appsettings)?.[1];
    if (!connectionString) throw new Error('Template appsettings.json has no Chronicle connection string');
    const mongo = /"Server":\s*"(mongodb:\/\/[^"]+)"/.exec(appsettings)?.[1];
    if (!mongo) throw new Error('Template appsettings.json has no MongoDB server');
    return `The \`cratis\` template's \`docker-compose.yml\` runs \`${image}\` and publishes Chronicle on \`localhost:35000\` and MongoDB on \`localhost:27017\`. Its \`appsettings.json\` sets \`Cratis:Chronicle:ConnectionString\` to \`${connectionString}\` and \`Cratis:MongoDB:Server\` to \`${mongo}\`.`;
}

export function quickCardText({ card, body, rows, services, revision, otherCard }) {
    const parts = [
        `# Cratis quick card: ${card.label}`,
        '> One complete worked example, copied from the Cratis AI route card. HTML documentation is canonical; open the product indexes below for anything not covered.',
        `Source: https://github.com/Cratis/AI/blob/${revision}/${card.source}\n${card.verifiedBy}`,
        `## Versions this example is checked against\n\n${rows}\n\nPin these exact versions to reproduce it; newer releases can differ.`,
    ];
    if (card.services && services) parts.push(`## Local services\n\n${services}`);
    parts.push('Backticked `cratis-…` names are skills in the Cratis AI corpus (https://www.cratis.io/ai/). Without the corpus, use the product indexes at the end.');
    parts.push(body);
    const next = [...card.products.map(product => link(`${product} documentation index`, `/${product}/llms.txt`))];
    if (otherCard) next.push(link(otherCard.label, otherCard.route));
    parts.push(`## Next\n\n${next.join('\n')}`);
    return `${parts.join('\n\n')}\n`;
}

export function formatBytes(bytes) {
    return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

/** Show the size of every `.txt` export a link points to; rerunning replaces the previous size. */
export function withExportSizes(text, sizes) {
    return text.split('\n').map(line => {
        const match = /^(- \[[^\n]*?\]\(https:\/\/www\.cratis\.io(\/[^)\s]*\.txt)\))(?:: (.*))?$/.exec(line);
        if (!match || match[2].endsWith('/llms.txt') || !sizes.has(match[2])) return line;
        const notes = (match[3] ?? '').replace(/^\d+(?:\.\d)? (?:KB|MB)\.? ?/, '');
        return `${match[1]}: ${formatBytes(sizes.get(match[2]))}${notes ? `. ${notes}` : ''}`;
    }).join('\n');
}

async function exists(file) {
    try {
        await fs.access(file);
        return true;
    } catch {
        return false;
    }
}

function revisionOf(aiRoot) {
    try {
        return execFileSync('git', ['-C', aiRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'main';
    } catch {
        return 'main';
    }
}

/** Build the quick cards from a Cratis/AI checkout and a Cratis/Templates checkout. */
export async function loadQuickCards({ aiRoot, templatesRoot, strict = false }) {
    if (!await exists(aiRoot)) {
        const message = `Cratis/AI checkout not found at ${aiRoot}; quick cards are not published.`;
        if (strict) throw new Error(message);
        console.warn(`::warning title=LLM quick cards::${message}`);
        return [];
    }
    const compatibility = await fs.readFile(path.join(aiRoot, COMPATIBILITY), 'utf8');
    const services = templateServices(
        await fs.readFile(path.join(templatesRoot, COMPOSE), 'utf8'),
        await fs.readFile(path.join(templatesRoot, APPSETTINGS), 'utf8'),
    );
    const revision = revisionOf(aiRoot);
    const cards = [];
    for (const card of QUICK_CARDS) {
        const body = quickCardBody(await fs.readFile(path.join(aiRoot, card.source), 'utf8'), card.drop);
        const otherCard = QUICK_CARDS.find(other => other !== card);
        const text = quickCardText({ card, body, rows: compatibilityRows(compatibility, card.versions), services, revision, otherCard });
        cards.push({ ...card, text });
    }
    return cards;
}
