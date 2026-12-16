import { createHash } from 'node:crypto';
import type { Listing, Row, Source, Status } from './domain.ts';

export const str = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

function required(value: unknown, name: string): string {
    const result = str(value);
    if (!result) throw Error(`Missing ${name}`);
    return result;
}

const key = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const norm = (value: string) => value.trim().toUpperCase().replace(/\s+/g, ' ');

function integer(value: unknown, name: string): number | null {
    const text = str(value);
    if (!text) return null;
    if (!/^\d+$/.test(text)) throw Error(`Invalid ${name}`);
    const number = Number(text);
    if (!Number.isSafeInteger(number)) throw Error(`Invalid ${name}`);
    return number;
}

function date(value: unknown): string | null {
    const text = str(value);
    if (!text) return null;
    const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const iso = match ? `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : text;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)
        || !Number.isFinite(Date.parse(iso))
        || new Date(iso).toISOString().slice(0, 10) !== iso)
        throw Error('Invalid date');
    return iso;
}

function bool(value: unknown): boolean | null {
    if (value === true || value === false) return value;
    const text = str(value).toLowerCase();
    if (!text) return null;
    if (text === 'true' || text === 'false') return text === 'true';
    throw Error('Invalid mileage flag');
}

/** Convert one source row into a listing without mutating state. */
export function normalize(r: Row, s: Source): Listing {
    const uid = required(r.uid, 'uid');
    let year = integer(r.year, 'year');
    let make = str(r.make);
    let model = str(r.model);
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
    let status: Status = 'unknown';
    let askingPrice: number | null = null;
    let highestBid: number | null = null;
    let soldPrice: number | null = null;
    let unclassifiedPrice: number | null = null;
    let lotDate: string | null = null;
    let soldDate: string | null = null;
    let inStockDate: string | null = null;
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
    return {
        id, source: s.id, uid, vehicleId, status, askingPrice, highestBid,
        soldPrice, unclassifiedPrice, currency, odometer, odometerUnit,
        mileageUnknown: bool(r.total_mileage_unknown), lotDate, soldDate,
        inStockDate, url, year, make: norm(make), model: norm(model),
        identifier, identifierType,
    };
}
