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
