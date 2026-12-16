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
    sourceObservedAt?: Record<string, string>;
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
export function parseCsv(text: string): Row[] {
    const rows: string[][] = [];
    let row: string[] = [], cell = '', quoted = false, closed = false;
    text = text.replace(/^\uFEFF/, '');
    function field() {
        row.push(cell);
        cell = '';
        closed = false;
    }
    function line() {
        field();
        if (row.some(x => x !== '')) rows.push(row);
        row = [];
    }
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') {
                    cell += '"';
                    i++;
                } else {
                    quoted = false;
                    closed = true;
                }
            } else cell += c;
            continue;
        }
        if (c === '"') {
            if (cell || closed) throw Error('Invalid CSV quote');
            quoted = true;
        } else if (c === ',') field();
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            line();
        } else {
            if (closed) throw Error('Unexpected text after CSV quote');
            cell += c;
        }
    }
    if (quoted) throw Error('Unterminated CSV quote');
    if (cell || row.length || closed) line();
    const header = rows.shift()?.map(value => value.trim());
    if (!header?.length || header.some(value => !value) || new Set(header).size !== header.length)
        throw Error('Invalid CSV header');
    return rows.map((record, index) => {
        if (record.length !== header.length)
            throw Error(`CSV width mismatch at record ${index + 2}`);
        return Object.fromEntries(header.map((name, column) => [name, record[column]]));
    });
}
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
        if (status === 'sold' && !saleEvidence)
            throw Error('Missing dealer sale evidence');
        if (soldDate && inStockDate && soldDate < inStockDate)
            throw Error('Sale predates inventory');
        if (raw === 'HIGH_BID')
            throw Error('Unsupported dealer bid status');
    }
    return { id, source: s.id, uid, vehicleId, status, askingPrice, highestBid, soldPrice, unclassifiedPrice, currency, odometer, odometerUnit, mileageUnknown: bool(r.total_mileage_unknown), lotDate, soldDate, inStockDate, url, year, make: norm(make), model: norm(model), identifier, identifierType };
}
/**
 * Apply one source snapshot. The caller supplies observation time, not import time.
 * Older snapshots cannot overwrite newer data. Reject all conflicting new VIN
 * identities rather than selecting a winner by row order.
 */
export function ingest(state: State, rows: Row[], source: Source, observedAt: string) {
    const timestamp = Date.parse(observedAt);
    if (!Number.isFinite(timestamp)) throw Error('Invalid observation time');

    const report = {
        source: source.id,
        received: rows.length,
        inserted: 0,
        updated: 0,
        unchanged: 0,
        rejected: [] as { row: number; uid: string; reason: string }[],
    };
    const reject = (r: Row, index: number, reason: string) =>
        report.rejected.push({ row: index + 1, uid: str(r.uid), reason });

    // Legacy state has no source watermark; derive it from retained history.
    const watermark = state.sourceObservedAt && Object.hasOwn(state.sourceObservedAt, source.id)
        ? Date.parse(state.sourceObservedAt[source.id] ?? '') : NaN;
    let previous = Number.isFinite(watermark) ? watermark : -Infinity;
    for (const event of state.history) {
        if (event.after.source !== source.id) continue;
        const time = Date.parse(event.observedAt);
        if (Number.isFinite(time)) previous = Math.max(previous, time);
    }
    if (timestamp < previous) {
        rows.forEach((r, index) => reject(r, index, 'Stale source snapshot'));
        return report;
    }

    const groups = new Map<string, number>();
    for (const r of rows) {
        const uid = str(r.uid);
        if (uid) groups.set(uid, (groups.get(uid) ?? 0) + 1);
    }

    const candidates: { index: number; listing: Listing }[] = [];
    const identities = new Map<string, Set<string>>();
    for (const [index, r] of rows.entries()) {
        try {
            if ((groups.get(str(r.uid)) ?? 0) > 1)
                throw Error('Duplicate UID in snapshot; ambiguous ordering');
            const listing = normalize(r, source);
            const old = state.listings[listing.id];
            if (old && old.vehicleId !== listing.vehicleId)
                throw Error('Listing identity changed; review required');
            const existing = state.vehicles[listing.vehicleId];
            if (existing && (existing.year !== listing.year || existing.make !== listing.make || existing.model !== listing.model))
                throw Error('Vehicle identity conflict; review required');
            const variants = identities.get(listing.vehicleId) ?? new Set<string>();
            variants.add(JSON.stringify([listing.year, listing.make, listing.model]));
            identities.set(listing.vehicleId, variants);
            candidates.push({ index, listing });
        } catch (error) {
            reject(r, index, error instanceof Error ? error.message : String(error));
        }
    }

    for (const { index, listing } of candidates) {
        if ((identities.get(listing.vehicleId)?.size ?? 0) > 1) {
            reject(rows[index]!, index, 'Conflicting vehicle identities in snapshot');
            continue;
        }
        const old = state.listings[listing.id];
        if (old && JSON.stringify(old) === JSON.stringify(listing)) {
            report.unchanged++;
            continue;
        }
        if (!state.vehicles[listing.vehicleId]) {
            const { vehicleId: id, identifier, identifierType, year, make, model } = listing;
            state.vehicles[id] = { id, identifier, identifierType, year, make, model };
        }
        state.listings[listing.id] = listing;
        state.history.push({ listingId: listing.id, observedAt, before: old ?? null, after: listing });
        if (old) report.updated++;
        else report.inserted++;
    }
    if (report.inserted + report.updated + report.unchanged > 0) {
        // Object.fromEntries avoids special property setter names in source IDs.
        state.sourceObservedAt = Object.fromEntries([
            ...Object.entries(state.sourceObservedAt ?? {}), [source.id, observedAt],
        ]);
    }
    report.rejected.sort((a, b) => a.row - b.row);
    return report;
}
