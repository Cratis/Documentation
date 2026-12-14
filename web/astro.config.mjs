// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

// @ts-check
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import mermaid from 'astro-mermaid';
import remarkGfm from 'remark-gfm';
import { remarkMermaidPrerender, closeBrowser } from './scripts/mermaid-prerender.mjs';
import { remarkVariantTabs } from './scripts/remark-variant-tabs.mjs';
import { rehypeFocusableTables } from './scripts/rehype-focusable-tables.mjs';
import { LLM_SETS } from './scripts/llm-sets.mjs';
import { PAGE_SEPARATOR } from './scripts/llm-bulk.mjs';
import { docArtifactsIntegration } from './scripts/doc-artifacts-integration.mjs';
import starlightLlmsTxt from 'starlight-llms-txt';
import starlightPageActions from 'starlight-page-actions';
import starlightScrollToTop from 'starlight-scroll-to-top';
import starlightImageZoom from 'starlight-image-zoom';
import starlightSidebarTopics from 'starlight-sidebar-topics';

// One topic per product, generated from each product's toc.yml by
// scripts/sync-content.mjs. starlight-sidebar-topics renders these as an icon
// rail at the top of the sidebar (the aspire.dev pattern).
/** @typedef {{ id?: string, label: string, link: string, icon?: string, items: any[] }} ProductTopic */
/** @type {ProductTopic[]} */
let productTopics;
try {
    productTopics = JSON.parse(readFileSync(new URL('./src/generated/topics.json', import.meta.url), 'utf8'));
} catch {
    productTopics = [
        { label: 'Chronicle', link: 'chronicle', icon: 'seti:db', items: [{ autogenerate: { directory: 'chronicle' } }] },
        { label: 'Arc', link: 'arc', icon: 'puzzle', items: [{ autogenerate: { directory: 'arc' } }] },
        { label: 'Components', link: 'components', icon: 'laptop', items: [{ autogenerate: { directory: 'components' } }] },
    ];
}

// Weekly cross-repo release digests, synced from the Cratis/.github repo's
// `release-digests/` folder by scripts/sync-content.mjs. Sorted descending by
// week (newest first) at sync time.
/** @typedef {{ slug: string, label: string }} ReleaseDigestEntry */
/** @type {ReleaseDigestEntry[]} */
let releaseDigests;
try {
    releaseDigests = JSON.parse(readFileSync(new URL('./src/generated/release-digests.json', import.meta.url), 'utf8'));
} catch {
    releaseDigests = [];
}
const releaseDigestsNavItem = releaseDigests.length
    ? {
        label: 'Release Digests',
        collapsed: true,
        items: [
            { label: 'Overview', slug: 'release-digests' },
            ...releaseDigests.map((digest) => ({ label: digest.label, slug: `release-digests/${digest.slug}` })),
        ],
    }
    : null;

// Chronicle MCP and Prompter each ship a full toc.yml-driven sidebar of their own
// (generated like any other product topic), but in the nav they surface as
// sub-sections of the hand-authored "AI" topic below rather than getting their
// own icon-rail entry. Pull their generated topics out of the flat product list
// before building the rail.
const chronicleMcpTopic = productTopics.find((topic) => topic.id === 'chronicle-mcp');
const prompterTopic = productTopics.find((topic) => topic.id === 'prompter');
productTopics = productTopics.filter((topic) => topic.id !== 'chronicle-mcp' && topic.id !== 'prompter');

// The three EventModelers.ai build kits (one per language) are generated like any
// other product topic, but in the nav they surface nested under the hand-authored
// "EventModelers.ai" group in the "Cratis Stack" topic below, not as their own
// icon-rail entries — the same pattern chronicle-mcp/prompter use under "AI".
const eventModelersCSharpTopic = productTopics.find((topic) => topic.id === 'eventmodelers-ai/csharp');
const eventModelersKotlinTopic = productTopics.find((topic) => topic.id === 'eventmodelers-ai/kotlin');
const eventModelersJavaTopic = productTopics.find((topic) => topic.id === 'eventmodelers-ai/java');
productTopics = productTopics.filter((topic) => !topic.id?.startsWith('eventmodelers-ai/'));

// Fundamentals.Go (sourced from Cratis/Fundamentals.Go) surfaces as a "Go" section inside the
// Fundamentals topic, beside C# and TypeScript, rather than as a separate icon-rail entry.
// Fundamentals.Go, Chronicle.Go and Arc.Go follow one pattern: each is
// generated as its own topic but surfaces as a collapsed section inside its parent product's
// topic. A section goes after the named anchor item, or at the end if that item is renamed.
const nestedSections = [
    // Go sits after the 'TypeScript' label in Cratis/Fundamentals' toc.yml, or last if it is renamed.
    { id: 'fundamentals/go', parent: 'fundamentals', label: 'Go', after: 'TypeScript' },
    // `into` appends the section inside the named top-level group, so Go is a peer of the
    // other languages there rather than a stray item at the root of the sidebar.
    { id: 'chronicle/go', parent: 'chronicle', label: 'Go client', into: 'Client SDKs' },
    { id: 'arc/go', parent: 'arc', label: 'Go', into: 'Backend' },
];
function withNestedSection(items, section, nestedTopic) {
    const nested = { label: section.label, collapsed: true, items: nestedTopic.items };
    if (section.into) {
        const target = items.find((item) => item.label === section.into && Array.isArray(item.items));
        if (target) {
            return items.map((item) => item === target ? { ...item, items: [...item.items, nested] } : item);
        }
    }
    const anchorIndex = items.findIndex((item) => item.label === section.after);
    return anchorIndex === -1
        ? [...items, nested]
        : [...items.slice(0, anchorIndex + 1), nested, ...items.slice(anchorIndex + 1)];
}
for (const section of nestedSections) {
    const nestedTopic = productTopics.find((topic) => topic.id === section.id);
    if (!nestedTopic) continue;
    productTopics = productTopics.map((topic) => topic.id === section.parent
        ? { ...topic, items: withNestedSection(topic.items, section, nestedTopic) }
        : topic);
}
productTopics = productTopics.filter((topic) => !nestedSections.some((section) => section.id === topic.id));

// The first topic gathers the site-level, cross-product pages (hand-authored in
// web/, not owned by any product): the "why", the capstone, samples, tools.
const overviewTopic = {
    id: 'overview',
    label: 'Cratis Platform',
    link: 'cratis-stack',
    icon: 'open-book',
    items: [
        { label: 'Cratis Platform', slug: 'cratis-stack' },
        { label: 'Why developers choose Cratis', slug: 'why-cratis' },
        {
            label: 'Concepts',
            collapsed: true,
            items: [
                { label: 'Overview', slug: 'concepts' },
                { label: 'What is event sourcing?', slug: 'concepts/event-sourcing' },
                { label: 'CQRS explained', slug: 'concepts/cqrs' },
                { label: 'Event store vs. a regular database', slug: 'concepts/event-store' },
                { label: 'Event modeling', link: '/event-modeling/' },
                { label: 'Keeping decisions correct', slug: 'concepts/keeping-decisions-correct' },
                { label: 'The Dynamic Consistency Boundary', slug: 'concepts/dynamic-consistency-boundary' },
                { label: 'Read this first: write-side consistency', slug: 'concepts/read-this-first-write-side-consistency' },
                { label: 'Projections and read models', slug: 'concepts/projections-and-read-models' },
                { label: 'Event-driven architecture vs. event sourcing', slug: 'concepts/event-driven-architecture' },
                { label: 'Event sourcing and GDPR', slug: 'concepts/event-sourcing-gdpr' },
                { label: 'Organization, workspace and namespace', slug: 'concepts/organization-workspace-namespace' },
            ],
        },
        {
            label: 'Compare',
            collapsed: true,
            items: [
                { label: 'Choose an event-sourcing tool', slug: 'compare' },
                { label: 'Marten vs Chronicle', slug: 'compare/marten-vs-chronicle' },
                { label: 'KurrentDB vs Chronicle', slug: 'compare/kurrentdb-vs-chronicle' },
                { label: 'TypeScript: Chronicle, Emmett and KurrentDB', slug: 'compare/typescript-event-sourcing' },
                { label: 'Compare event sourcing for .NET', slug: 'compare-event-sourcing-dotnet' },
                { label: 'Compare event sourcing on the JVM', slug: 'compare-event-sourcing-jvm' },
            ],
        },
        { label: 'Adopting Cratis', slug: 'adopting-cratis' },
        {
            label: 'Scenarios',
            collapsed: true,
            items: [
                { label: 'Overview', slug: 'scenarios' },
                { label: 'Build a full-stack feature', slug: 'build-a-full-app' },
                { label: 'Generate values with Screenplay, Stage and Arc', slug: 'generated-values' },
                { label: 'Decisions that hold, from model to frontend', slug: 'decisions-that-hold-walkthrough' },
                {
                    label: 'Camel Casing',
                    collapsed: true,
                    items: [
                        { label: 'Overview', slug: 'scenarios/camel-casing' },
                    ],
                },
                {
                    label: 'Vertical Slices',
                    collapsed: true,
                    items: [
                        { label: 'Overview', slug: 'scenarios/vertical-slices' },
                        { label: 'State Change', slug: 'scenarios/vertical-slices/state-change' },
                        { label: 'State View', slug: 'scenarios/vertical-slices/state-view' },
                        { label: 'Automation', slug: 'scenarios/vertical-slices/automation' },
                        { label: 'Translator', slug: 'scenarios/vertical-slices/translator' },
                    ],
                },
                {
                    label: 'Real-Time Chat',
                    collapsed: true,
                    items: [
                        { label: 'Overview', slug: 'scenarios/chat' },
                        { label: 'In-Memory', slug: 'scenarios/chat/in-memory' },
                        { label: 'With RabbitMQ', slug: 'scenarios/chat/rabbitmq' },
                        { label: 'Frontend-Managed State', slug: 'scenarios/chat/change-stream' },
                        { label: 'Incremental Pushes', slug: 'scenarios/chat/incremental-pushes' },
                    ],
                },
            ],
        },
        {
            label: 'Adopt and trust',
            collapsed: true,
            items: [
                { label: 'Learning paths', slug: 'learning-paths' },
                { label: 'First projection — code walkthrough', link: '/learning-paths/#first-projection' },
                { label: 'FAQ', slug: 'faq' },
                { label: 'Version compatibility', slug: 'compatibility' },
                { label: 'Plan an upgrade', slug: 'upgrade-path' },
                { label: 'Production readiness', slug: 'production-readiness' },
                { label: 'Observability in Cratis', slug: 'observability' },
                { label: 'Collect Cratis telemetry', slug: 'collect-telemetry' },
                { label: 'Roadmap', slug: 'roadmap' },
                { label: 'Governance', slug: 'governance' },
                { label: 'Security', slug: 'security' },
                { label: 'Professional help', slug: 'professional-help' },
                { label: 'Community and help', slug: 'community' },
                { label: 'Feedback and suggestions', slug: 'feedback' },
            ],
        },
        {
            label: 'Chronicle in your language',
            collapsed: true,
            items: [
                { label: 'Overview', slug: 'chronicle-clients' },
                { label: 'Event sourcing in C# and .NET', slug: 'event-sourcing/dotnet' },
                { label: 'Event sourcing in TypeScript', slug: 'event-sourcing/typescript' },
                { label: 'Event sourcing in Kotlin and Java', slug: 'event-sourcing/kotlin' },
                { label: 'Event sourcing in Elixir', slug: 'event-sourcing/elixir' },
                { label: 'Event sourcing in Go', slug: 'event-sourcing/go' },
                { label: 'Event sourcing in Python', slug: 'event-sourcing/python' },
            ],
        },
        {
            label: 'CQRS by language',
            collapsed: true,
            items: [
                { label: 'CQRS in C# and .NET', slug: 'cqrs/dotnet' },
                { label: 'CQRS in TypeScript and Node.js', slug: 'cqrs/typescript' },
                { label: 'CQRS in Kotlin and Java', slug: 'cqrs/kotlin' },
                { label: 'CQRS in Elixir', slug: 'cqrs/elixir' },
            ],
        },
        { label: 'Studio', slug: 'studio' },
        { label: 'Event Modeling', slug: 'event-modeling' },
        { label: 'Spec-driven development', slug: 'spec-driven-development' },
        { label: 'Screenplay', link: '/screenplay/' },
        { label: 'Prologue', link: '/prologue/' },
        {
            label: 'Testing',
            collapsed: true,
            items: [
                { label: 'Testing with Cratis', slug: 'testing-with-cratis' },
                { label: 'Specifications', slug: 'specifications' },
            ],
        },
        {
            label: 'Tools',
            collapsed: true,
            items: [
                { label: 'VS Code extension', slug: 'tools/vscode-extension' },
                { label: 'Lens', slug: 'tools/lens' },
            ],
        },
        { label: 'Identity and tenancy', slug: 'identity-and-tenancy' },
        { label: 'Availability and rehearsals', slug: 'availability-and-rehearsals' },
        { label: 'Auth and compliance', slug: 'auth-and-compliance' },
        { label: 'Self-hosted identity profiles', slug: 'self-hosted-identity-profiles' },
        {
            label: 'EventModelers.ai',
            collapsed: true,
            items: [
                { label: 'Overview', slug: 'eventmodelers-ai' },
                ...(eventModelersCSharpTopic ? [{ label: eventModelersCSharpTopic.label, collapsed: true, items: eventModelersCSharpTopic.items }] : []),
                ...(eventModelersKotlinTopic ? [{ label: eventModelersKotlinTopic.label, collapsed: true, items: eventModelersKotlinTopic.items }] : []),
                ...(eventModelersJavaTopic ? [{ label: eventModelersJavaTopic.label, collapsed: true, items: eventModelersJavaTopic.items }] : []),
            ],
        },
        { label: 'Samples', slug: 'samples' },
        { label: 'Showcase and architectures', slug: 'showcase' },
        { label: "What's new", slug: 'whats-new' },
        { label: 'Pulse', slug: 'pulse' },
        { label: 'Glossary', slug: 'glossary' },
        { label: 'API reference', slug: 'api-reference' },
        ...(releaseDigestsNavItem ? [releaseDigestsNavItem] : []),
    ],
};

// AI-related pages gathered under one topic: the hand-authored explainer pages
// plus Chronicle MCP's and Prompter's own generated sidebars, nested here as
// sub-sections rather than separate icon-rail topics.
const aiTopic = {
    id: 'ai',
    label: 'AI',
    link: 'ai',
    icon: 'star',
    items: [
        { label: 'Agentic development with event sourcing', slug: 'agentic-development' },
        { label: 'Getting started', slug: 'ai/getting-started' },
        { label: 'Agent harness guide', slug: 'ai/harnesses' },
        { label: 'Concepts', slug: 'ai/concepts' },
        {
            label: 'Scenarios',
            items: [
                { label: 'Solo developer', slug: 'ai/scenarios/solo-developer' },
                { label: 'Team repository', slug: 'ai/scenarios/team-repository' },
                { label: 'Multiple harnesses', slug: 'ai/scenarios/multiple-harnesses' },
                { label: 'Cratis maintainer', slug: 'ai/scenarios/cratis-maintainer' },
                { label: 'Updates and rollback', slug: 'ai/scenarios/updates-and-rollback' },
            ],
        },
        { label: 'Profiles', slug: 'ai/profiles' },
        { label: 'Ecosystem support', slug: 'ai/ecosystems' },
        { label: 'Cratis maintainers', slug: 'ai/cratis-maintainers' },
        { label: 'Trust and distribution', slug: 'ai/trust-and-distribution' },
        { label: 'Plugins', slug: 'plugins' },
        { label: 'Code analysis', slug: 'code-analysis' },
        chronicleMcpTopic
            ? { label: chronicleMcpTopic.label, collapsed: true, items: chronicleMcpTopic.items }
            : { label: 'Chronicle MCP server', link: '/chronicle-mcp/' },
        prompterTopic
            ? { label: prompterTopic.label, collapsed: true, items: prompterTopic.items }
            : { label: 'Prompter — docs assistant', link: '/prompter/' },
    ],
};

// Insert the AI topic right after CLI in the icon rail.
const cliIndex = productTopics.findIndex((topic) => topic.id === 'cli');
const orderedProductTopics = cliIndex === -1
    ? [...productTopics, aiTopic]
    : [...productTopics.slice(0, cliIndex + 1), aiTopic, ...productTopics.slice(cliIndex + 1)];

const topics = [overviewTopic, ...orderedProductTopics];

// https://astro.build/config
export default defineConfig({
    site: 'https://www.cratis.io',
    // NOTE: if the site is served under cratis.io/docs, set `base: '/docs'`.
    // GFM tables render in plain `.md`, but astro-mermaid injects plugins via the
    // (now-deprecated) `markdown.remarkPlugins` path, which leaves MDX's own `gfm`
    // flag falsy — so tables silently vanished from every `.mdx` page (front door,
    // why-cratis, …). Adding remark-gfm here makes it part of the inherited plugin
    // set that `@astrojs/mdx` re-applies (extendMarkdownConfig), restoring tables.
    markdown: {
        // remarkMermaidPrerender renders ```mermaid and ```eventmodeling to SVG
        // at build time (before astro-mermaid's plugin sees it); Mermaid blocks it
        // can't render fall through to astro-mermaid's client-side rendering.
        // Expand snippet tabs first so their Mermaid fences can be pre-rendered too.
        remarkPlugins: [remarkGfm, remarkVariantTabs, remarkMermaidPrerender],
        rehypePlugins: [rehypeFocusableTables],
    },
    integrations: [
        // Shut down the build-time Mermaid Chrome instance when the build ends.
        {
            name: 'mermaid-prerender-cleanup',
            hooks: { 'astro:build:done': async () => { await closeBrowser(); } },
        },
        // astro-mermaid transforms ```mermaid code fences into rendered diagrams.
        // Must run before Starlight so Expressive Code does not claim the fences.
        mermaid({
            theme: 'default',
            // autoTheme MUST stay off: its theme-change observer strips
            // data-processed from every pre.mermaid and re-renders client-side,
            // which would clobber the build-time pre-rendered SVGs. Light/dark is
            // handled entirely by cratis.css (the SVG colors come from CSS vars
            // that flip with the theme), so the JS re-render isn't needed.
            autoTheme: false,
            // Only used for the rare diagram the build-time renderer can't handle
            // (it falls through to client-side). Match the build-time config so a
            // fallback looks the same; colors are themed via CSS on the SVG.
            mermaidConfig: {
                fontFamily: "'Inter Variable', Inter, system-ui, -apple-system, sans-serif",
                flowchart: { padding: 14, nodeSpacing: 55, rankSpacing: 60, useMaxWidth: true },
            },
        }),
        starlight({
            title: 'Cratis',
            // Site-owned pages use git history (the CI checkout fetches it); synced product pages
            // get `lastUpdated` frontmatter from their source repository in sync-content.mjs.
            lastUpdated: true,
            description:
                'Build event-sourced and CQRS applications with Cratis Platform. Its open-source tools include Chronicle, an MIT-licensed event-sourcing database. Chronicle stores events in MongoDB, PostgreSQL, SQL Server, or SQLite and has clients for .NET, TypeScript, Kotlin/Java, and Elixir, with Arc and Components completing the type-safe stack.',
            // Head.astro chooses the section image; keep the global card type here.
            head: [
                { tag: 'link', attrs: { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' } },
                { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' } },
                { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
            ],
            logo: {
                light: './src/assets/cratis-mark-light.svg',
                dark: './src/assets/cratis-mark-dark.svg',
                alt: '',
            },
            // Preload the brand fonts (see the component) so a cold load doesn't
            // paint in a fallback and then reflow when the web font swaps in.
            components: {
                Head: './src/components/Head.astro',
                // Adds a labelled Community: Discord link under the default footer.
                Footer: './src/components/Footer.astro',
                // Desktop collapse toggles for the left sidebar and right table of contents.
                PageFrame: './src/components/PageFrame.astro',
                PageSidebar: './src/components/PageSidebar.astro',
                PageTitle: './src/components/ProductPageTitle.astro',
            },
            favicon: '/favicon.ico',
            customCss: [
                // Brand fonts are declared in src/components/Head.astro with
                // `font-display: optional` (not @fontsource's `swap`) to avoid
                // the cold-load font-swap reflow. cratis.css points
                // --sl-font / --sl-font-mono at them.
                './src/styles/cratis.css',
            ],
            // Keep the right "On this page" list short — top-level sections only.
            tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 2 },
            // Aspire-style code blocks: vivid dark + soft light theme, rounded frames.
            expressiveCode: {
                themes: ['laserwave', 'slack-ochin'],
                styleOverrides: { borderRadius: '0.5rem' },
                // Map DocFX-era custom code-fence languages to plain text so they don't warn.
                shiki: {
                    langAlias: {
                        env: 'ini', pdl: 'text', ebnf: 'text', pql: 'text',
                        gitignore: 'text', flow: 'text', screenplay: 'text',
                    },
                },
            },
            social: [
                { icon: 'rss', label: 'Blog', href: 'https://blog.cratis.io' },
                { icon: 'github', label: 'GitHub', href: 'https://github.com/cratis' },
                { icon: 'discord', label: 'Discord', href: 'https://discord.gg/kt4AMpV8WV' },
                { icon: 'youtube', label: 'YouTube', href: 'https://www.youtube.com/@CratisStack' },
            ],
            editLink: {
                // Per-product content is generated from product repos; site-level pages live here.
                baseUrl: 'https://github.com/cratis/Documentation/edit/main/web/',
            },
            plugins: [
                // Product icon rail + per-product sidebar (the aspire.dev "topics" look).
                starlightSidebarTopics(topics, {
                    // The splash homepage and 404 belong to no product.
                    exclude: ['/', '/404'],
                    // Section-landing pages appear in the nav as collapsible groups,
                    // not listed leaves, so map every page slug to its topic by glob.
                    topics: {
                        overview: ['/cratis-stack', '/why-cratis', '/compare', '/compare/**', '/compare-event-sourcing-dotnet', '/compare-event-sourcing-jvm', '/adopting-cratis', '/chronicle-clients', '/event-sourcing/**', '/cqrs/**', '/scenarios', '/scenarios/**', '/learning-paths', '/faq', '/compatibility', '/upgrade-path', '/production-readiness', '/observability', '/collect-telemetry', '/roadmap', '/governance', '/security', '/work-with-us', '/professional-help', '/community', '/feedback', '/studio', '/event-modeling', '/spec-driven-development', '/testing-with-cratis', '/specifications', '/tools', '/tools/**', '/auth-and-compliance', '/identity-and-tenancy', '/availability-and-rehearsals', '/self-hosted-identity-profiles', '/build-a-full-app', '/generated-values', '/decisions-that-hold-walkthrough', '/eventmodelers-ai', '/eventmodelers-ai/**', '/samples', '/showcase', '/whats-new', '/pulse', '/glossary', '/api-reference'],
                        chronicle: ['/chronicle', '/chronicle/**'],
                        arc: ['/arc', '/arc/**'],
                        components: ['/components', '/components/**'],
                        authproxy: ['/authproxy', '/authproxy/**'],
                        identity: ['/identity', '/identity/**'],
                        showrunner: ['/showrunner', '/showrunner/**'],
                        cli: ['/cli', '/cli/**'],
                        choreography: ['/choreography', '/choreography/**'],
                        templates: ['/templates', '/templates/**'],
                        ai: ['/ai', '/ai/**', '/agentic-development', '/plugins', '/code-analysis', '/chronicle-mcp', '/chronicle-mcp/**', '/prompter', '/prompter/**'],
                        fundamentals: ['/fundamentals', '/fundamentals/**'],
                        contributing: ['/contributing', '/contributing/**'],
                        architecture: ['/architecture', '/architecture/**'],
                        screenplay: ['/screenplay', '/screenplay/**'],
                        stage: ['/stage', '/stage/**'],
                        prologue: ['/prologue', '/prologue/**'],
                    },
                }),
                // Per-page action row: Copy Markdown + Open in AI assistant + Share.
                starlightPageActions(),
                // Floating "back to top" button (also on the splash homepage).
                starlightScrollToTop({ showTooltip: true, showOnHomepage: true }),
                // Click-to-zoom for screenshots and diagrams.
                starlightImageZoom(),
                // Generates /llms.txt and /llms-full.txt so AI assistants can ground answers.
                // The description/details lead with the full product and client breadth so
                // an assistant reading only /llms.txt still gets the whole picture.
                starlightLlmsTxt({
                    projectName: 'Cratis',
                    // emit-llm-indexes.mjs filters pages by this marker, then removes it.
                    pageSeparator: PAGE_SEPARATOR,
                    minify: { note: false, tip: false, details: false, whitespace: false },
                    customSets: LLM_SETS.map(({ label, paths, product, area }) => ({
                        label,
                        paths,
                        description: `For canonical page URLs and citations see https://www.cratis.io/${product}/${area}/llms.txt`,
                    })),
                    // The postbuild index adds product and area links for the
                    // sources actually present in this build.
                    description:
                        'Cratis Platform brings together tools for event-sourced and CQRS applications, collaborative design, and agentic engineering. Chronicle is its event-sourcing database and processing runtime, with a first-class .NET SDK and clients for TypeScript, Kotlin/Java (JVM), Python, Elixir, and Go, each with its own documented capabilities. Storage-provider implementations include MongoDB (default), PostgreSQL, SQL Server, and SQLite.',
                    details: [
                        '## About Cratis',
                        '',
                        '- Cratis Platform combines open-source event sourcing and CQRS tools with optional products such as Studio and Direct.',
                        '- Products: Chronicle (event store and runtime), Arc (CQRS framework with generated TypeScript proxies), Components (React UI library), Fundamentals, Specifications, CLI, Workbench, Chronicle MCP, Cratis AI (rules and skills for AI agents), Screenplay (declarative event-modeling language), Stage (Screenplay compilation, code rendering, and sandbox execution), Prologue (event-model discovery from selected system signals), Studio (paid collaborative design product, open for sign-up with a 14-day trial), and Cratis Direct (control plane for agentic engineering; access opens in stages).',
                        '- Licence: MIT applies to the open-source Cratis products, not to every Cratis offering. Studio is paid.',
                        '- Languages: Chronicle has a first-class .NET client and clients for TypeScript, Kotlin/Java, Python, Elixir, and Go, each with its own capability limits. Arc runs on ASP.NET Core, Spring Boot and Node.js; its TypeScript backend is published on npm at 1.0.0. Components targets React.',
                        '- Storage: MongoDB (default), PostgreSQL, Microsoft SQL Server, or SQLite.',
                        '- Downloads: over 2.5 million downloads across NuGet, npm, Docker Hub and Hex, counted October 2026. Chronicle, including its predecessors Aksio Cratis and the Dolittle Runtime: over 1.5 million downloads. Arc, including Aksio Cratis Applications and the Dolittle SDK: over 1.2 million downloads.',
                        '- Get it from NuGet, npm, Maven Central, Hex, Docker Hub, and GitHub (https://github.com/Cratis).',
                        '- Built by Cratis, a small company that builds and maintains the platform.',
                        '- Capability map: https://www.cratis.io/cratis-stack/#capability-map. Support matrix: https://www.cratis.io/compatibility/#support-matrix.',
                        '',
                        '## Key facts',
                        '',
                        '- Chronicle exposes a language-agnostic gRPC/protobuf boundary; its kernel runs on Microsoft Orleans.',
                        '- Arc is an opinionated CQRS application framework — commands, queries, validation, authorization, and TypeScript proxy generation. It is implemented for ASP.NET Core and for Spring Boot on the JVM, and both generate against the same TypeScript packages. It works without event sourcing; Chronicle integration is optional.',
                        '- Components is a React component library aligned with Arc patterns: command dialogs, typed forms, and query-backed data tables.',
                        '- The CLI and Workbench are the inspection and diagnosis surfaces for Chronicle: events, observers, projections, read models, and failed partitions.',
                        '- Screenplay is the declarative event-modeling language that Stage and Studio build on.',
                        '- Stage compiles Screenplay, renders reviewable code, and runs supported behavior in a disposable sandbox. The sandbox is not a production host, and Stage does not implement the full language.',
                    ].join('\n'),
                }),
            ],
        }),
        docArtifactsIntegration(fileURLToPath(new URL('./src/content/docs/', import.meta.url))),
    ],
});
