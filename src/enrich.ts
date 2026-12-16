import type { State, Vehicle } from './import.ts';
export const endpoint = (v: Vehicle) => `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(v.identifier)}?format=json&modelyear=${v.year}`;
export type Capture = {
    url: string;
    retrievedAt: string;
    mode: 'captured' | 'live';
    response: unknown;
};
export type Provider = (v: Vehicle) => Promise<Capture>;
/**
 * Fetch one vPIC result, retrying only transient failures. Requests remain
 * sequential to avoid unnecessary pressure on the public service.
 */
export function makeLiveProvider(
    request: typeof fetch = fetch,
    pause: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Provider {
    return async vehicle => {
        const url = endpoint(vehicle);
        for (let attempt = 0; attempt < 3; attempt++) {
            let response: Response;
            try {
                response = await request(url, {
                    signal: AbortSignal.timeout(8000), redirect: 'error',
                    headers: { accept: 'application/json' },
                });
            } catch (error) {
                if (attempt === 2) throw error;
                await pause(500 * 2 ** attempt);
                continue;
            }
            if (!response.ok) {
                await response.body?.cancel();
                if (attempt < 2 && (response.status === 429 || [500, 502, 503, 504].includes(response.status))) {
                    const retryAfter = response.headers.get('retry-after');
                    const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
                    // Do not ignore a long rate-limit window by retrying early.
                    if (seconds > 8 || (retryAfter && !/^\d+$/.test(retryAfter)))
                        throw Error(`NHTSA HTTP ${response.status}; defer retry`);
                    await pause(Math.max(500 * 2 ** attempt, seconds * 1000));
                    continue;
                }
                throw Error(`NHTSA HTTP ${response.status}`);
            }
            const reader = response.body?.getReader();
            if (!reader) throw Error('Empty NHTSA response');
            const chunks: Uint8Array[] = [];
            let size = 0;
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > 1024 * 1024) {
                        await reader.cancel();
                        throw Error('NHTSA response exceeds 1 MiB');
                    }
                    chunks.push(value);
                }
            } finally {
                reader.releaseLock();
            }
            return {
                url, retrievedAt: new Date().toISOString(), mode: 'live',
                response: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            };
        }
        throw Error('NHTSA retry attempts exhausted');
    };
}
export const live = makeLiveProvider();

export async function enrich(state: State, provider: Provider) {
    const report = { enriched: 0, skipped: 0, failed: 0 };
    for (const v of Object.values(state.vehicles)) {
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
    }
    return report;
}
