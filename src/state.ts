import type { State } from './import.ts';

const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string';
const timestamp = (value: unknown) => string(value) && Number.isFinite(Date.parse(value));
const hash = (value: unknown): value is string => string(value) && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown) => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);

/** Validate persisted data at the storage boundary; do not silently repair it. */
export function validateState(value: unknown): State {
    const invalid = () => { throw Error('Invalid state file'); };
    if (!record(value) || !record(value.vehicles) || !record(value.listings)
        || !Array.isArray(value.history) || !Array.isArray(value.enrichmentIssues))
        throw Error('Invalid state file');
    const vehicles = value.vehicles;
    for (const [id, vehicle] of Object.entries(vehicles)) {
        if (!hash(id) || !record(vehicle) || vehicle.id !== id
            || !string(vehicle.identifier) || !['vin', 'chassis'].includes(String(vehicle.identifierType))
            || !Number.isSafeInteger(vehicle.year) || !string(vehicle.make) || !string(vehicle.model))
            invalid();
        if (record(vehicle) && vehicle.enrichment !== undefined) {
            const e = vehicle.enrichment;
            if (!record(e) || !string(e.source) || !timestamp(e.retrievedAt)
                || !['live', 'captured'].includes(String(e.mode)) || !record(e.fields)
                || Object.values(e.fields).some(v => !string(v))) invalid();
        }
    }
    const validListing = (id: string, listing: unknown): boolean => {
        if (!hash(id) || !record(listing) || listing.id !== id || !hash(listing.vehicleId)
            || !Object.hasOwn(vehicles, listing.vehicleId)) return false;
        return ['source', 'uid', 'currency', 'url', 'make', 'model', 'identifier'].every(k => string(listing[k]))
            && Number.isSafeInteger(listing.year)
            && ['available', 'sold', 'not_sold', 'withdrawn', 'unknown'].includes(String(listing.status))
            && ['vin', 'chassis'].includes(String(listing.identifierType))
            && ['askingPrice', 'highestBid', 'soldPrice', 'unclassifiedPrice', 'odometer'].every(k => integer(listing[k]))
            && [null, 'mi', 'km'].includes(listing.odometerUnit as string | null)
            && [null, true, false].includes(listing.mileageUnknown as boolean | null)
            && ['lotDate', 'soldDate', 'inStockDate'].every(k => listing[k] === null || timestamp(listing[k]));
    };
    for (const [id, listing] of Object.entries(value.listings)) if (!validListing(id, listing)) invalid();
    for (const event of value.history) {
        if (!record(event) || !hash(event.listingId) || !Object.hasOwn(value.listings, event.listingId)
            || !timestamp(event.observedAt) || !validListing(event.listingId, event.after)
            || (event.before !== null && !validListing(event.listingId, event.before))) invalid();
    }
    for (const issue of value.enrichmentIssues) {
        if (!record(issue) || !hash(issue.vehicleId) || !Object.hasOwn(vehicles, issue.vehicleId)
            || !string(issue.message)) invalid();
    }
    if (value.sourceObservedAt !== undefined && (!record(value.sourceObservedAt)
        || Object.values(value.sourceObservedAt).some(v => !timestamp(v)))) invalid();
    return value as unknown as State;
}
