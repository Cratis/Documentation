// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PAGE_MARKER, PAGE_SEPARATOR, SIZE_WARNINGS, absoluteFullTextLinks, budgetResult, compactFullText, llmBudget, isCuratedPage, isLogPage, isRootFullTextExcluded, sizeWarnings, withoutExcludedPages, withoutPageMarkers } from './llm-bulk.mjs';

it('makes root-relative download links absolute without rewriting code or other destinations', () => {
    const content = [
        '[Guide](/components/#setup) [External](//example.com/)',
        '[Reference]: /components/tutorial/',
        '`[Literal](/components/)` [Fragment](#setup)',
        '```markdown',
        '[Example](/components/)',
        '```',
    ].join('\n');
    const expected = content.replace('(/components/#setup)', '(https://www.cratis.io/components/#setup)')
        .replace(': /components/tutorial/', ': https://www.cratis.io/components/tutorial/');
    assert.equal(absoluteFullTextLinks(content, 'https://www.cratis.io/components/'), expected);
});

describe('LLM export budgets', () => {
    it('enforces the full-text budget on family downloads', () => {
        const route = '/families/chronicle/llms-full.txt';
        assert.equal(llmBudget(route), 19_000_000);
        assert.deepEqual(budgetResult(new Map([[route, 19_000_001]]), true), {
            exceeded: [{ route, bytes: 19_000_001, budgetBytes: 19_000_000 }], failed: true,
        });
        assert.equal(budgetResult(new Map([[route, 19_000_000]]), true).failed, false);
    });

    it('allows missing exports and exports at or below each byte budget even when enforced', () => {
        assert.deepEqual(budgetResult(new Map(), true), { exceeded: [], failed: false });
        for (const { route, bytes } of SIZE_WARNINGS) {
            for (const size of [bytes - 1, bytes]) {
                assert.deepEqual(budgetResult(new Map([[route, size]]), true), { exceeded: [], failed: false });
            }
        }
    });

    it('applies the quick-card budget at any depth', () => {
        assert.equal(llmBudget('/screenplay/llms-quick.txt'), 15_000);
    });

    it('returns each exceeded budget with actual and allowed bytes, failing only when enforced', () => {
        const sizes = new Map(SIZE_WARNINGS.map(({ route, bytes }) => [route, bytes + 1]));
        const exceeded = [
            { route: '/llms-small.txt', bytes: 400_001, budgetBytes: 400_000 },
            { route: '/llms-full.txt', bytes: 19_000_001, budgetBytes: 19_000_000 },
            { route: '/llms-quick.txt', bytes: 15_001, budgetBytes: 15_000 },
        ];
        assert.deepEqual(budgetResult(sizes), { exceeded, failed: false });
        assert.deepEqual(budgetResult(sizes, true), { exceeded, failed: true });
        assert.equal(sizeWarnings(sizes).length, 3);
        assert.ok(sizeWarnings(sizes).every(message => message.startsWith('::warning title=LLM export size::')));
    });
});

describe('log page detection', () => {
    it('matches release digests and changelog pages', () => {
        for (const slug of ['release-digests', 'release-digests/2026-09-28-to-2026-10-05', 'chronicle/changelog', 'changelogs'])
            assert.ok(isLogPage(slug), slug);
    });

    it('keeps ordinary documentation about releases', () => {
        for (const slug of ['fundamentals/go/releases', 'arc/backend/typescript/contributing/releases', 'contributing/consuming-pre-releases',
            'screenplay/screens-release-acceptance', 'chronicle/release-process', 'chronicle/changelog-format'])
            assert.ok(!isLogPage(slug), slug);
    });
});

describe('root full-text exclusions', () => {
    it('omits logs, generated API pages, contributor workflows and verification ledgers', () => {
        for (const slug of ['release-digests/2026-10-20', 'chronicle/changelog', 'api', 'api/dotnet/type',
            'contributing', 'contributing/building', 'chronicle/contributing/clients/api',
            'arc/backend/elixir/contributing/build-and-release', 'arc/go/parity', 'chronicle/go/parity',
            'fundamentals/go/parity', 'screenplay/screens-release-acceptance', 'stage/reference/corpus-conformance',
            'components/decisions', 'components/decisions/0003-kernel-boundary',
            'eventmodelers-ai/csharp/decisions/kit-directory-name',
            'arc/go/releases', 'chronicle/go/releases', 'fundamentals/go/releases', 'whats-new',
            'chronicle/building-a-client', 'chronicle/building-a-client/checklist',
            'ai/cratis-maintainers', 'ai/scenarios/cratis-maintainer']) {
            assert.equal(isRootFullTextExcluded(slug), true, slug);
        }
    });

    it('keeps feature guides, capability limits and release-policy documentation', () => {
        for (const slug of ['api-reference', 'chronicle/go', 'chronicle/release-process',
            'chronicle/go/read-models/decision-reads', 'arc/backend/elixir/limits-and-gaps',
            'arc/backend/kotlin/reference/parity', 'chronicle/go/integrations/authentication-evidence',
            'screenplay/screens-capability-matrix', 'screenplay/semantic-conformance',
            'screenplay/contributions', 'cli/reference/release-notes', 'components/migration/3-to-4',
            'arc/backend/csharp/development/generating-principal', 'chronicle/contributing-guide',
            'chronicle/workbench/development']) {
            assert.equal(isRootFullTextExcluded(slug), false, slug);
        }
    });
});

describe('exclusion helpers', () => {
    it('drops only segments whose title belongs solely to excluded pages', () => {
        const content = `# Keep\n\nx${PAGE_SEPARATOR}# Shared\n\nkept${PAGE_SEPARATOR}# Digest\n\ny\n`;
        const pages = [{ title: 'Keep' }, { title: 'Shared' }, { title: 'Shared', excluded: true }, { title: 'Digest', excluded: true }];
        const out = withoutExcludedPages(content, pages);
        assert.ok(out.includes('# Keep') && out.includes('# Shared') && !out.includes('# Digest'));
    });

    it('returns content unchanged when nothing is excluded, and removes markers', () => {
        assert.equal(withoutExcludedPages('a', [{ title: 'A' }]), 'a');
        assert.equal(withoutPageMarkers(`a${PAGE_SEPARATOR}b${PAGE_MARKER}`), 'a\n\nb');
    });
});

describe('full export compaction', () => {
    it('drops section anchor lines and collapses table padding outside code', () => {
        const input = '## Title\n\n[Section titled “Title”](#title)\n\nText\n\n| A    | B      |\n| ---- | ------ |\n| x    | y      |\n';
        assert.equal(compactFullText(input), '## Title\n\nText\n\n| A | B |\n| --- | --- |\n| x | y |\n');
    });

    it('keeps spaces and dashes inside table cells', () => {
        const input = '| `a  b`    | `----`  |\n| :---- | -----: |\n| x\\|  y | z |';
        assert.equal(compactFullText(input), '| `a  b` | `----` |\n| :--- | ---: |\n| x\\|  y | z |');
    });

    it('leaves tilde and longer fences untouched', () => {
        const code = '~~~\n| A    |\n~~~\n````md\n```\n| B    |\n```\n````\n| c  |';
        assert.equal(compactFullText(code), '~~~\n| A    |\n~~~\n````md\n```\n| B    |\n```\n````\n| c |');
    });

    it('leaves fenced code untouched', () => {
        const code = '```text\n| A    | B |\n[Section titled “X”](#x)\n```\n| a  | b |';
        assert.equal(compactFullText(code), '```text\n| A    | B |\n[Section titled “X”](#x)\n```\n| a | b |');
    });
});


describe('curated starting points', () => {
    it('selects product overviews, first steps and core concepts rather than every page', () => {
        for (const slug of ['chronicle', 'chronicle/get-started', 'chronicle/get-started/first-event', 'chronicle/concepts/events', 'chronicle/projections']) {
            assert.equal(isCuratedPage(slug, 'chronicle'), true, slug);
        }
        for (const slug of ['chronicle/events/append', 'chronicle/configuration/storage', 'chronicle/tutorial/deep/reference']) {
            assert.equal(isCuratedPage(slug, 'chronicle'), false, slug);
        }
        assert.equal(isCuratedPage('fundamentals/go/getting-started', 'fundamentals/go'), true);
        assert.equal(isCuratedPage('cratis-stack'), true);
        assert.equal(isCuratedPage('community'), false);
    });

    it('enforces the same budgets for product and nested-product downloads', () => {
        const sizes = new Map([
            ['/chronicle/llms-small.txt', 400_001],
            ['/fundamentals/go/llms-full.txt', 19_000_001],
            ['/arc/llms-small.txt', 400_000],
            ['/cli/llms-full.txt', 19_000_000],
            ['/other.txt', 19_000_001],
        ]);
        const result = budgetResult(sizes, true);
        assert.equal(result.failed, true);
        assert.deepEqual(result.exceeded.map(item => item.route), ['/chronicle/llms-small.txt', '/fundamentals/go/llms-full.txt']);
        assert.equal(budgetResult(sizes).failed, false);
    });
});
