import type { Listing, Row, Source, State } from './domain.ts';
import { normalize, str } from './normalize.ts';

export type { Listing, Row, Source, State, Status, Vehicle } from './domain.ts';
export { parseCsv, parseInput } from './parse.ts';

export const empty = (): State => ({ vehicles: {}, listings: {}, history: [], enrichmentIssues: [] });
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
