import type { State, Vehicle } from './import.ts';
export const endpoint = (v: Vehicle) => `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(v.identifier)}?format=json&modelyear=${v.year}`;
export type Capture = {
    url: string;
    retrievedAt: string;
    mode: 'captured' | 'live';
    response: unknown;
};
export type Provider = (v: Vehicle) => Promise<Capture>;
export const live: Provider = async (v) => { const url = endpoint(v); const r = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { accept: 'application/json' } }); if (!r.ok)
    throw Error(`NHTSA HTTP ${r.status}`); return { url, retrievedAt: new Date().toISOString(), mode: 'live', response: await r.json() }; };
export async function enrich(state: State, provider: Provider) { const report = { enriched: 0, skipped: 0, failed: 0 }; for (const v of Object.values(state.vehicles)) {
    if (v.identifierType !== 'vin') {
        report.skipped++;
        continue;
    }
    try {
        const c = await provider(v);
        if (c.url !== endpoint(v))
            throw Error('Unexpected API source');
        const body = c.response as {
            Count?: number;
            Results?: Record<string, unknown>[];
        };
        const r = body?.Results?.[0];
        if (body?.Count !== 1 || body.Results?.length !== 1 || !r || r.VIN !== v.identifier || String(r.ErrorCode) !== '0')
            throw Error('Invalid or incomplete VIN decode');
        if (Number(r.ModelYear) !== v.year || String(r.Make).toUpperCase() !== v.make || String(r.Model).toUpperCase() !== v.model)
            throw Error('Decoded identity conflict');
        const fields: Record<string, string> = {};
        for (const name of ['BodyClass', 'EngineCylinders', 'EngineHP', 'EngineModel', 'FuelTypePrimary', 'DisplacementL', 'PlantCountry', 'Trim', 'TransmissionStyle']) {
            if (typeof r[name] === 'string' && r[name])
                fields[name] = r[name] as string;
        }
        if (!Object.keys(fields).length)
            throw Error('No decoded characteristics');
        // A partial or stale capture must not erase previously verified facts.
        if (!Number.isFinite(Date.parse(c.retrievedAt)))
            throw Error('Invalid enrichment timestamp');
        if (v.enrichment && (Date.parse(c.retrievedAt) < Date.parse(v.enrichment.retrievedAt)
            || Object.keys(v.enrichment.fields).some(name => !Object.hasOwn(fields, name))))
            throw Error('Stale or incomplete enrichment capture');
        v.enrichment = { source: c.url, retrievedAt: c.retrievedAt, mode: c.mode, fields };
        report.enriched++;
    }
    catch (e) {
        state.enrichmentIssues.push({ vehicleId: v.id, message: e instanceof Error ? e.message : String(e) });
        report.failed++;
    }
} return report; }
