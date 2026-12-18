// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { compatibilityRows, formatBytes, loadQuickCards, quickCardBody, templateServices, withExportSizes } from './llm-quick.mjs';

const fence = '```csharp\npublic record Booked(Guid Id);\n```';
const card = `# Title\n\n## Contents\n\n- One\n- Two\n\nIntro paragraph.\n\n## One\n\n${fence}\n\nSee [docs](https://www.cratis.io/a).\n\n## Leave this card\n\nRead a skill.\n`;

describe('quickCardBody', () => {
    it('keeps the intro and fences verbatim and drops the corpus-only wrapper', () => {
        const body = quickCardBody(card, ['Leave this card']);
        assert.ok(body.startsWith('Intro paragraph.'));
        assert.ok(body.includes(fence));
        assert.ok(!/^# Title|## Contents|- One|Leave this card|Read a skill/m.test(body));
    });

    for (const [name, markdown, drop] of [
        ['a missing dropped section', card, ['Missing']],
        ['a relative link', card.replace('https://www.cratis.io/a', '../skill.md'), ['Leave this card']],
        ['no code fence', card.replace(fence, 'text'), ['Leave this card']],
    ]) {
        it(`fails on ${name}`, () => assert.throws(() => quickCardBody(markdown, drop)));
    }
});

describe('compatibilityRows', () => {
    const table = '| Product | Release | Packages |\n| --- | --- | --- |\n| Arc | 24.9.0 | `Cratis` |\n| Screenplay | 7.37.0 | tool |\n| Standalone | **7.37.0** | x |\n';

    it('copies the named rows verbatim', () => {
        assert.equal(compatibilityRows(table, ['Arc']), '| Product | Release | Packages |\n| --- | --- | --- |\n| Arc | 24.9.0 | `Cratis` |');
    });

    it('names a missing row', () => assert.throws(() => compatibilityRows(table, ['Chronicle']), /Chronicle/));
});

describe('templateServices', () => {
    const compose = 'image: cratis/chronicle:latest-development\nports:\n  - 127.0.0.1:27017:27017\n  - 127.0.0.1:35000:35000\n';
    const settings = '{"ConnectionString": "chronicle://dev:pw@localhost:35000", "Server": "mongodb://localhost:27017"}';

    it('extracts the image, ports, connection string and MongoDB server', () => {
        const text = templateServices(compose, settings);
        for (const value of ['cratis/chronicle:latest-development', 'chronicle://dev:pw@localhost:35000', 'mongodb://localhost:27017']) assert.ok(text.includes(value));
    });

    it('fails when a port is not published', () => assert.throws(() => templateServices(compose.replace('35000:35000', '1:1'), settings)));
});

describe('withExportSizes', () => {
    const sizes = new Map([['/chronicle/llms-full.txt', 2_500_000], ['/llms-quick.txt', 12_001]]);

    it('sizes .txt export links only, leaving llms.txt and HTML links alone', () => {
        const text = withExportSizes([
            '- [Full](https://www.cratis.io/chronicle/llms-full.txt): Readable Markdown.',
            '- [Quick](https://www.cratis.io/llms-quick.txt)',
            '- [Index](https://www.cratis.io/chronicle/llms.txt)',
            '- [Page](https://www.cratis.io/chronicle/)',
        ].join('\n'), sizes);
        assert.equal(text, [
            '- [Full](https://www.cratis.io/chronicle/llms-full.txt): 2.5 MB. Readable Markdown.',
            '- [Quick](https://www.cratis.io/llms-quick.txt): 13 KB',
            '- [Index](https://www.cratis.io/chronicle/llms.txt)',
            '- [Page](https://www.cratis.io/chronicle/)',
        ].join('\n'));
    });

    it('replaces a previous size instead of duplicating it', () => {
        const once = withExportSizes('- [Full](https://www.cratis.io/chronicle/llms-full.txt): Notes.', sizes);
        assert.equal(withExportSizes(once, new Map([['/chronicle/llms-full.txt', 900]])), '- [Full](https://www.cratis.io/chronicle/llms-full.txt): 1 KB. Notes.');
    });

    it('formats byte boundaries', () => {
        assert.deepEqual([999, 1000, 1001, 999_999, 1_000_000].map(formatBytes), ['1 KB', '1 KB', '2 KB', '1000 KB', '1.0 MB']);
    });
});

describe('loadQuickCards', () => {
    const missing = path.resolve(import.meta.dirname, '../../.ai-work/does-not-exist');

    it('skips quietly when the checkout is missing outside CI', async () => {
        assert.deepEqual(await loadQuickCards({ aiRoot: missing, templatesRoot: missing, strict: false }), []);
    });

    it('fails when the checkout is missing in CI', async () => {
        await assert.rejects(loadQuickCards({ aiRoot: missing, templatesRoot: missing, strict: true }));
    });
});
