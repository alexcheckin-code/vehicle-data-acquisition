# Input sources

Public documentation examined 2026-12-14:

- Auction specification: https://support.classic.com/auction-data-specifications
- Dealer specification: https://support.classic.com/dealer-data-specifications
- Partner ingestion API: https://www.classic.com/insights/lot-data-ingestion-api-documentation/
- Auction CSV: https://support.classic.com/hubfs/API%20Docs/AuctionName-YYYYMMDD.csv
- Dealer CSV: https://support.classic.com/hubfs/CLASSIC.COM%20Dealer%20Feed%20Information%20-%20Example.csv?hsLang=en
- NHTSA API: https://vpic.nhtsa.dot.gov/api/ and https://vpic.nhtsa.dot.gov/about/
- Position: https://news.ycombinator.com/item?id=50716606

Both official CSV templates were successfully fetched via a web extraction tool (fresh preferred) and inspected. The included `*-official-header.csv` files reproduce only the field names, not the source listings or descriptions. The auction template uses `odometer_type`, although the reference specifies `odometer_unit`; the adapter accepts either and rejects conflicts. The dealer template lacks `status`, uses `ask_price` and `sold_price`, and contains two conflicting examples with the same UID; the importer rejects ambiguous duplicate UIDs. The API reference also has inconsistent status vocabulary (`AVAILABLE`/`FOR_SALE`, `HIGH_BID`/`NOT_SOLD`). The adapter maps these aliases and never interprets an available auction price as a final sale.

`auction-initial.csv`, `auction-update.csv`, `dealer-initial.json`, and `dealer-update.json` are original synthetic records based on the public field contracts. The JSON format demonstrates a partner feed with dealer fields; it is not an official partner endpoint. URLs use `.invalid` reserved domains. All pricing, dates, mileage and listing histories are invented. The historical chassis is fictional. No auction dataset with established redistribution rights was obtained within scope; no CLASSIC.COM inventory access or scraping occurred. The sample VIN 1HGCM82633A004352 is widely published, e.g. https://openpublicapis.com/api/nhtsa. It is used only to request vehicle characteristics.

`evidence/nhtsa-honda.json` contains selected factual values transcribed from the actual public API response fetched on 2026-12-14 at the exact URL recorded in the file. The government vPIC platform permits public data use; the capture is not the original raw byte stream. A separate official partial VIN example was also retrieved; it was not used to merge identities. Direct Node.js API fetch was attempted and failed due to the environment's network restrictions. A connected reviewer can run `npm run live` to retrieve the complete actual response.
