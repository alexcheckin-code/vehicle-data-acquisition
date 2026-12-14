import { createHash } from 'node:crypto';
export type Row = Record<string, unknown>;
export type Source = {
    id: string;
    kind: 'auction' | 'dealer';
    format: 'csv' | 'json';
};
export type Status = 'available' | 'sold' | 'not_sold' | 'withdrawn' | 'unknown';
export type Listing = {
    id: string;
    source: string;
    uid: string;
    vehicleId: string;
    status: Status;
    askingPrice: number | null;
    highestBid: number | null;
    soldPrice: number | null;
    unclassifiedPrice: number | null;
    currency: string;
    odometer: number | null;
    odometerUnit: 'mi' | 'km' | null;
    mileageUnknown: boolean | null;
    lotDate: string | null;
    soldDate: string | null;
    inStockDate: string | null;
    url: string;
    year: number;
    make: string;
    model: string;
    identifier: string;
    identifierType: 'vin' | 'chassis';
};
export type Vehicle = {
    id: string;
    identifier: string;
    identifierType: 'vin' | 'chassis';
    year: number;
    make: string;
    model: string;
    enrichment?: {
        source: string;
        retrievedAt: string;
        mode: 'captured' | 'live';
        fields: Record<string, string>;
    };
};
export type State = {
    vehicles: Record<string, Vehicle>;
    listings: Record<string, Listing>;
    history: {
        listingId: string;
        observedAt: string;
        before: Listing | null;
        after: Listing;
    }[];
    enrichmentIssues: {
        vehicleId: string;
        message: string;
    }[];
};
export const empty = (): State => ({ vehicles: {}, listings: {}, history: [], enrichmentIssues: [] });
const str = (x: unknown) => typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '';
const required = (x: unknown, name: string) => { const s = str(x); if (!s)
    throw Error(`Missing ${name}`); return s; };
const key = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
function integer(x: unknown, name: string): number | null { if (str(x) === '')
    return null; if (!/^\d+$/.test(str(x)))
    throw Error(`Invalid ${name}`); const n = Number(x); if (!Number.isSafeInteger(n))
    throw Error(`Invalid ${name}`); return n; }
function date(x: unknown): string | null { const s = str(x); if (!s)
    return null; const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); const iso = m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : s; if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso)
    throw Error('Invalid date'); return iso; }
function bool(x: unknown): boolean | null { const s = str(x).toLowerCase(); if (x === true || x === false)
    return x; if (!s)
    return null; if (s === 'true' || s === 'false')
    return s === 'true'; throw Error('Invalid mileage flag'); }
// CSV: quoted commas, escaped quotes, CRLF, embedded newlines; reject ambiguous malformed files.
export function parseCsv(text: string): Row[] { const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false, closed = false; text = text.replace(/^\uFEFF/, ''); function field() { row.push(cell); cell = ''; closed = false; } function line() { field(); if (row.some(x => x !== ''))
    rows.push(row); row = []; } for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
        if (c === '"') {
            if (text[i + 1] === '"') {
                cell += '"';
                i++;
            }
            else {
                quoted = false;
                closed = true;
            }
        }
        else
            cell += c;
        continue;
    }
    if (c === '"') {
        if (cell || closed)
            throw Error('Invalid CSV quote');
        quoted = true;
    }
    else if (c === ',')
        field();
    else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n')
            i++;
        line();
    }
    else {
        if (closed)
            throw Error('Unexpected text after CSV quote');
        cell += c;
    }
} if (quoted)
    throw Error('Unterminated CSV quote'); if (cell || row.length || closed)
    line(); const header = rows.shift()?.map(s => s.trim()); if (!header?.length || header.some(x => !x) || new Set(header).size !== header.length)
    throw Error('Invalid CSV header'); return rows.map((r, i) => { if (r.length !== header.length)
    throw Error(`CSV width mismatch at record ${i + 2}`); return Object.fromEntries(header.map((h, j) => [h, r[j]])); }); }
export function parseInput(text: string, format: Source['format']): Row[] { if (format === 'csv')
    return parseCsv(text); const v: unknown = JSON.parse(text); if (!Array.isArray(v) || v.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
    throw Error('Expected JSON array of objects'); return v; }
function normalize(r: Row, s: Source): Listing {
    const uid = required(r.uid, 'uid');
    let year = integer(r.year, 'year'), make = str(r.make), model = str(r.model);
    if (!year || !make || !model) {
        const t = str(r.title).match(/^(\d{4})\s+(\S+)\s+(.+)$/);
        if (!t)
            throw Error('Missing year/make/model');
        year ??= Number(t[1]);
        make ||= t[2];
        model ||= t[3];
    }
    if (year < 1886 || year > 2100)
        throw Error('Invalid year');
    const identifier = norm(required(r.vin, 'vin/chassis'));
    const modern = year >= 1981;
    if (modern && !/^[A-HJ-NPR-Z0-9]{17}$/.test(identifier))
        throw Error('Invalid modern VIN format');
    if (!modern && !/^[A-Z0-9][A-Z0-9 ./-]{1,39}$/.test(identifier))
        throw Error('Invalid chassis format');
    const identifierType = modern ? 'vin' : 'chassis';
    const id = key(s.id, uid); // historical IDs are source-scoped: no unsupported cross-venue merge
    const vehicleId = modern ? key('vin', identifier) : key('chassis', s.id, norm(make), String(year), identifier);
    const currency = required(r.currency, 'currency').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency))
        throw Error('Invalid currency format');
    const unit = str(r.odometer_unit).toLowerCase(), alias = str(r.odometer_type).toLowerCase();
    if (unit && alias && unit !== alias)
        throw Error('Conflicting odometer units');
    const odometerUnit = unit || alias || null;
    if (odometerUnit !== null && odometerUnit !== 'mi' && odometerUnit !== 'km')
        throw Error('Invalid odometer unit');
    const odometer = integer(r.odometer, 'odometer');
    if (odometer !== null && !odometerUnit)
        throw Error('Missing odometer unit');
    const url = required(r.url, 'url');
    if (!['https:', 'http:'].includes(new URL(url).protocol))
        throw Error('Invalid source URL');
    let status: Status = 'unknown', askingPrice = null, highestBid = null, soldPrice = null, unclassifiedPrice = null, lotDate = null, soldDate = null, inStockDate = null;
    const raw = norm(str(r.status)).replace(/ /g, '_');
    const states: Record<string, Status> = { AVAILABLE: 'available', FOR_SALE: 'available', SOLD: 'sold', NOT_SOLD: 'not_sold', HIGH_BID: 'not_sold', WITHDRAWN: 'withdrawn' };
    if (raw && !Object.hasOwn(states, raw))
        throw Error('Unknown status');
    if (s.kind === 'auction') {
        if (!raw)
            throw Error('Missing auction status');
        status = states[raw];
        lotDate = date(r.lot_date);
        if (!lotDate)
            throw Error('Missing lot date');
        const p = integer(r.price, 'price');
        if (status === 'sold') {
            if (p === null)
                throw Error('Missing sold price');
            soldPrice = p;
            soldDate = lotDate;
        }
        else if (status === 'not_sold') {
            if (p === null)
                throw Error('Missing final bid');
            highestBid = p;
        }
        else
            unclassifiedPrice = p;
    }
    else {
        askingPrice = integer(r.ask_price, 'asking price');
        soldPrice = integer(r.sold_price, 'sold price');
        soldDate = date(r.sold_date);
        inStockDate = date(r.in_stock_date);
        if (askingPrice === null)
            throw Error('Missing asking price');
        const saleEvidence = soldDate !== null || soldPrice !== null;
        status = raw ? states[raw] : saleEvidence ? 'sold' : 'available';
        if (saleEvidence && status !== 'sold')
            throw Error('Conflicting dealer sale evidence');
        if (raw === 'HIGH_BID')
            throw Error('Unsupported dealer bid status');
    }
    return { id, source: s.id, uid, vehicleId, status, askingPrice, highestBid, soldPrice, unclassifiedPrice, currency, odometer, odometerUnit, mileageUnknown: bool(r.total_mileage_unknown), lotDate, soldDate, inStockDate, url, year, make: norm(make), model: norm(model), identifier, identifierType };
}
export function ingest(state: State, rows: Row[], source: Source, observedAt: string) { const report = { source: source.id, received: rows.length, inserted: 0, updated: 0, unchanged: 0, rejected: [] as {
        row: number;
        uid: string;
        reason: string;
    }[] }; const groups = new Map<string, number>(); for (const r of rows) {
    const uid = str(r.uid);
    if (uid)
        groups.set(uid, (groups.get(uid) || 0) + 1);
} for (const [index, r] of rows.entries()) {
    try {
        if ((groups.get(str(r.uid)) || 0) > 1)
            throw Error('Duplicate UID in snapshot; ambiguous ordering');
        const l = normalize(r, source);
        const old = state.listings[l.id];
        if (old && old.vehicleId !== l.vehicleId)
            throw Error('Listing identity changed; review required');
        const v = state.vehicles[l.vehicleId];
        if (v && (v.year !== l.year || v.make !== l.make || v.model !== l.model))
            throw Error('Vehicle identity conflict; review required');
        if (old && JSON.stringify(old) === JSON.stringify(l)) {
            report.unchanged++;
            continue;
        }
        if (!v)
            state.vehicles[l.vehicleId] = { id: l.vehicleId, identifier: l.identifier, identifierType: l.identifierType, year: l.year, make: l.make, model: l.model };
        state.listings[l.id] = l;
        state.history.push({ listingId: l.id, observedAt, before: old || null, after: l });
        old ? report.updated++ : report.inserted++;
    }
    catch (e) {
        report.rejected.push({ row: index + 1, uid: str(r.uid), reason: e instanceof Error ? e.message : String(e) });
    }
} return report; }
