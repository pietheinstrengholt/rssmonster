import { tokenizeSmartFolderQuery } from './smartFolderPresentation.js';
import { normalizeTagName } from '../utils/tags.js';

// Creates the complete default configuration used by the Smart Folder editor.
export function createEmptySmartFolderConfig() {
    return {
        name: '',
        limitCount: 50,
        categoryId: null,
        status: {
            unread: false,
            read: false,
            saved: false,
            openedOriginal: false,
            hot: false
        },
        date: {
            preset: '',
            useRelative: false,
            relativeAmount: 7,
            relativeUnit: 'd'
        },
        content: {
            tags: '',
            title: '',
            author: '',
            text: '',
            language: ''
        },
        scores: {
            quality: 0,
            freshness: 0
        },
        events: {
            isEvent: false,
            isNotEvent: false,
            isDeveloping: false,
            isNotDeveloping: false,
            useMinimumCount: false,
            minimumCount: 2
        },
        sort: {
            field: 'published-desc'
        },
        grouping: 'none'
    };
}

// Restores a query value for display in an editor field.
export function stripSmartFolderQuotes(value) {
    return String(value || '').replace(/^"|"$/g, '').replace(/\\(["\\])/g, '$1');
}

// Quotes generated values when whitespace or query punctuation requires it.
export function quoteSmartFolderValue(value) {
    return /[\s,"\\]/.test(value) ? `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"` : value;
}

// Reduces tag input to the single tag supported by the existing editor.
export function normalizeSmartFolderTag(value) {
    return normalizeTagName(value);
}

// Reads the numeric threshold suffix used by score filters.
export function parseSmartFolderScoreToken(token) {
    const match = token.match(/(\d+\.?\d*|\.\d+)$/);
    return match ? Number(match[1]) : 0;
}

// Applies a relative first-seen token to an editor configuration.
function applyFirstSeenToken(config, token) {
    const match = token.match(/^firstSeen:(\d+)([hd])$/i);
    if (!match) return;

    config.date.useRelative = true;
    config.date.relativeAmount = Number(match[1]);
    config.date.relativeUnit = match[2].toLowerCase();
}

// Keeps only the first supported tag when a query contains tag filters.
function appendDraftTag(config, tag) {
    if (config.content.tags) return;
    config.content.tags = normalizeSmartFolderTag(tag);
}

// Applies an event-count token while preserving the editor's fallback minimum.
function applyEventCountToken(config, token) {
    const match = token.match(/(\d+)$/);
    config.events.useMinimumCount = true;
    config.events.minimumCount = match ? Number(match[1]) : 2;
}

const SMART_FOLDER_SORT_FIELDS = {
    topstories: 'topStories',
    recommended: 'recommended',
    quality: 'quality',
    desc: 'published-desc',
    asc: 'published-asc'
};

// Maps stored sort identifiers onto the editor's select values.
function applySortToken(config, token) {
    const parsedSortValue = token.split(':')[1]?.toLowerCase();
    const sortField = SMART_FOLDER_SORT_FIELDS[parsedSortValue];

    if (sortField) config.sort.field = sortField;
}

// Structured rules without a control stay in the original query, outside the free text field.
export function parseSmartFolderQuery(query, initialConfig = createEmptySmartFolderConfig()) {
    const config = initialConfig;
    const freeText = [];

    tokenizeSmartFolderQuery(query).forEach(token => {
        const cleaned = token.replace(/[.,;]+$/, '');
        const lower = cleaned.toLowerCase();

        if (/^category:[1-9]\d*$/i.test(cleaned)) config.categoryId = Number(cleaned.slice(9));
        else if (lower === 'unread:true') {
            config.status.unread = true;
            config.status.read = false;
        } else if (lower === 'read:true') {
            config.status.read = true;
            config.status.unread = false;
        } else if (lower === 'saved:true') config.status.saved = true;
        else if (lower === 'openedoriginal:true') config.status.openedOriginal = true;
        else if (lower === 'hot:true') config.status.hot = true;
        else if (['@today', '@yesterday', '@lastweek'].includes(lower)) config.date.preset = lower;
        else if (/^firstseen:\d+[hd]$/i.test(cleaned)) applyFirstSeenToken(config, cleaned);
        else if (/^tag:/i.test(cleaned)) appendDraftTag(config, stripSmartFolderQuotes(cleaned.slice(cleaned.indexOf(':') + 1)));
        else if (/^title:/i.test(cleaned)) config.content.title = stripSmartFolderQuotes(cleaned.slice(cleaned.indexOf(':') + 1));
        else if (/^author:/i.test(cleaned)) config.content.author = stripSmartFolderQuotes(cleaned.slice(cleaned.indexOf(':') + 1));
        else if (/^language:/i.test(cleaned)) config.content.language = cleaned.slice(cleaned.indexOf(':') + 1);
        else if (/^quality:/i.test(cleaned)) config.scores.quality = parseSmartFolderScoreToken(cleaned);
        else if (/^freshness:/i.test(cleaned)) config.scores.freshness = parseSmartFolderScoreToken(cleaned);
        else if (lower === 'event:true') config.events.isEvent = true;
        else if (lower === 'event:false') config.events.isNotEvent = true;
        else if (lower === 'developing:true') config.events.isDeveloping = true;
        else if (lower === 'developing:false') config.events.isNotDeveloping = true;
        else if (/^eventcount:/i.test(cleaned)) applyEventCountToken(config, cleaned);
        else if (/^sort:/i.test(cleaned)) applySortToken(config, cleaned);
        else if (/^grouping:(none|event)$/i.test(cleaned)) config.grouping = cleaned.split(':')[1].toLowerCase();
        else if (/^limit:/i.test(cleaned)) config.limitCount = Number(cleaned.split(':')[1]) || 50;
        else if (!/^[a-z]+:/i.test(cleaned)) freeText.push(stripSmartFolderQuotes(cleaned));
    });

    config.content.text = freeText.join(' ');
    if (config.events.isDeveloping) config.grouping = 'event';
    return config;
}

// Generates the persisted query using the editor's established token order and canonical operators.
export function buildSmartFolderQuery(config) {
    const parts = [];

    if (config.categoryId) parts.push(`category:${config.categoryId}`);
    if (config.status.unread) parts.push('unread:true');
    if (config.status.read) parts.push('read:true');
    if (config.status.saved) parts.push('saved:true');
    if (config.status.openedOriginal) parts.push('openedOriginal:true');
    if (config.status.hot) parts.push('hot:true');

    if (config.date.useRelative && config.date.relativeAmount) {
        parts.push(`firstSeen:${config.date.relativeAmount}${config.date.relativeUnit}`);
    } else if (config.date.preset === '@last7days') {
        parts.push('firstSeen:7d');
    } else if (config.date.preset === '@last30days') {
        parts.push('firstSeen:30d');
    } else if (config.date.preset) {
        parts.push(config.date.preset);
    }

    if (config.content.tags.trim()) {
        parts.push(`tag:${quoteSmartFolderValue(normalizeSmartFolderTag(config.content.tags))}`);
    }

    if (config.content.title) parts.push(`title:${quoteSmartFolderValue(config.content.title)}`);
    if (config.content.author) parts.push(`author:${quoteSmartFolderValue(config.content.author)}`);
    if (config.content.language) parts.push(`language:${config.content.language}`);
    if (config.content.text) parts.push(quoteSmartFolderValue(config.content.text));

    if (config.scores.quality > 0) parts.push(`quality:>=${Number(config.scores.quality).toFixed(2)}`);
    if (config.scores.freshness > 0) parts.push(`freshness:>=${Number(config.scores.freshness).toFixed(2)}`);

    if (config.events.isEvent) parts.push('event:true');
    if (config.events.isNotEvent) parts.push('event:false');
    if (config.events.isDeveloping) parts.push('developing:true');
    if (config.events.isNotDeveloping) parts.push('developing:false');
    if (config.events.useMinimumCount) parts.push(`eventCount:>=${config.events.minimumCount}`);

    if (!config.sort.field || config.sort.field === 'published-desc') {
        parts.push('sort:desc');
    } else if (config.sort.field === 'published-asc') {
        parts.push('sort:asc');
    } else if (config.sort.field) {
        parts.push(`sort:${config.sort.field}`);
    }

    parts.push(`grouping:${config.events.isDeveloping ? 'event' : config.grouping || 'none'}`);
    parts.push(`limit:${config.limitCount}`);
    return parts.join(' ');
}

// The visual controls cannot represent every operator, repeated term or quoted phrase.
function controlKey(token) {
    if (/^(read|unread):/i.test(token)) return 'status';
    if (/^(@today|@yesterday|@lastweek)$|^firstseen:/i.test(token)) return 'date';
    return token.match(/^([a-z]+):/i)?.[1].toLowerCase() || 'text';
}

export function editSmartFolderQuery(query, initial, draft) {
    const generated = buildSmartFolderQuery(draft);
    if (!query) return generated;

    const original = tokenizeSmartFolderQuery(query);
    const previous = new Map(tokenizeSmartFolderQuery(buildSmartFolderQuery(initial)).map(token => [controlKey(token), token]));
    const next = new Map(tokenizeSmartFolderQuery(generated).map(token => [controlKey(token), token]));
    // Presentation controls are always emitted, including defaults for older folders.
    const changed = new Set(['sort', 'grouping', 'limit']);
    for (const key of [...previous.keys(), ...next.keys()]) {
        if (previous.get(key) !== next.get(key)) changed.add(key);
    }
    for (const key of ['quality', 'freshness']) {
        if (initial.scores[key] !== draft.scores[key]) changed.add(key);
    }
    const preserved = original.filter(token => !changed.has(controlKey(token)));
    for (const [key, token] of next) {
        if (changed.has(key)) preserved.push(token);
    }
    return preserved.join(' ');
}
