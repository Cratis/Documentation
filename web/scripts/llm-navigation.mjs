// Copyright (c) Cratis. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

function recordHeading(headings, entry, areas) {
    // Mixed-area groups are sidebar categories, not area names. A wrapper
    // around a single group should not replace the inner area's label.
    if (areas.size !== 1) return;
    const [area] = areas;
    if (!area || (entry.items.length === 1 && headings.has(area))) return;
    headings.set(area, entry.label);
}

function sidebarNavigation(items, areaOf) {
    const order = new Map();
    const headings = new Map();
    function visit(entries) {
        const areas = new Set();
        for (const entry of entries) {
            if (entry.slug) {
                if (!order.has(entry.slug)) order.set(entry.slug, order.size);
                areas.add(areaOf(entry.slug));
            } else if (entry.items) {
                const descendants = visit(entry.items);
                for (const area of descendants) areas.add(area);
                recordHeading(headings, entry, descendants);
            }
        }
        return areas;
    }
    visit(items);
    return { order, headings };
}

export function productNavigation(key, pages, sidebar) {
    const prefix = `${key}/`;
    const areaSegment = (slug) => slug.startsWith(prefix) ? slug.slice(prefix.length).split('/')[0] : '';
    // A folder defines an area. A same-slug landing can live beside the folder;
    // other standalone root pages belong to the overview, regardless of name.
    const areaFolders = new Set(pages.filter(page => page.inFolder).map(page => areaSegment(page.slug)));
    const areaOf = (slug) => areaFolders.has(areaSegment(slug)) ? areaSegment(slug) : '';
    const { order, headings } = sidebarNavigation(sidebar, areaOf);
    const rank = (page) => order.get(page.slug) ?? Number.MAX_SAFE_INTEGER;
    const compare = (a, b) => rank(a) - rank(b) || a.order - b.order || a.slug.localeCompare(b.slug);
    const groups = new Map();
    for (const page of [...pages].sort(compare)) {
        const area = areaOf(page.slug);
        if (!groups.has(area)) groups.set(area, []);
        groups.get(area).push(page);
    }
    const start = ['get-started', 'getting-started', 'tutorial']
        .map(area => pages.find(page => page.slug === `${key}/${area}`)).find(Boolean);
    const overview = (groups.get('') ?? []).filter(page => page !== start);
    const areas = [...groups].filter(([area]) => area).sort(([a], [b]) => a.localeCompare(b)).map(([area, pages]) => ({
        area, pages,
        heading: headings.get(area) ?? pages.find(page => page.slug === `${key}/${area}`)?.title
            ?? area.replace(/[-_]/g, ' ').replace(/^./, character => character.toUpperCase()),
    }));
    return { start, overview, areas };
}
