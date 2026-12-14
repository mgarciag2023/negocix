# Architecture rules

- Keep company-search representative terms and name qualification in a shared segment module, filtering normal and partial candidates before deduplication so generic commerce or CNAE alone cannot qualify a representative.

- Share São Paulo zone classification between the search form and server; qualify by known district/neighborhood and exact municipality before deduplication in normal and partial paths, never guessing unknown zones.

- Route company-directory searches through the authenticated `search-companies` edge function before restricting direct table reads; keep unrestricted company-search RPCs service-role-only so they cannot bypass that restriction. The access migration must succeed before switching the page to this function.

- Use account-scoped persistent snapshots for automatic admin reads, preserving immediate authorization checks and explicit refreshes; check stored segment timestamps before automatic aggregation to avoid repeated historical scans.

- Keep bar candidate terms and exact name qualification in the shared bar-segment module, applying qualification before deduplication and in normal, city-scan and partial paths so short words and ambiguous names cannot diverge by response path.

- Resolve Litoral Sul SC to complete municipalities in the shared regional resolver before city correction, using the existing per-city search and regional filters so beaches are included without statewide expansion.

- Keep seating-industry candidate terms and name qualification in the shared seating-industry module, used before deduplication and by both normal and partial search paths, so manufacturing relevance cannot diverge by response path.
- Do not use broad furniture CNAEs to bypass seating-industry name qualification; require the approved product scope plus manufacturing evidence in business names because classifications alone cannot establish relevance.
- Keep toilet-paper candidate terms, manufacturing/supply qualification and reviewed CNPJ registries in the shared toilet-paper-industry module; fetch verified CNPJs directly and filter normal, city-scan and partial paths before deduplication. The manufacturers category must exclude all suppliers and distributors; keep those in their own category, require exact product plus corresponding evidence or an individually reviewed source, and never qualify by generic CNAE alone.
