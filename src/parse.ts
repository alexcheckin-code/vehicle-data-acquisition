import type { Row, Source } from './domain.ts';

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
export function parseInput(text: string, format: Source['format']): Row[] {
    if (format === 'csv') return parseCsv(text);
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
        throw Error('Expected JSON array of objects');
    return value;
}
