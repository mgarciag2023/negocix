# Seating industry search

## Toilet paper industry search
- [x] Separated manufacturers from suppliers/distributors, with strict manufacturer-only qualification in every result path and a dedicated supplier category.
- [x] 77 regressions passed; deployed and verified real searches: PR 12, SC 12 and RS 19 reviewed manufacturers, all active with valid phones and no suppliers, plus 7 reviewed RS suppliers in the separate category; no browser errors.
- [x] Included exact-product suppliers and distributors alongside manufacturers in every search path, with 20 individually sourced CNPJs and strict phone/relevance validation.
- [x] 71 regressions passed; deployed and verified real searches: PR 18 (12 manufacturers + 6 suppliers), SC 19 (12 + 7), RS 26 (19 + 7), totaling 63 reviewed active companies with valid phones and no browser errors.
- [x] Add the dedicated segment with exact-product retrieval and manufacturing qualification across normal, city-scan and partial results.
- [x] 65 regression tests passed; search/monitoring functions deployed; signed-in RS search returned five active manufacturers, all name-qualified with valid phone format and no browser errors.
- [x] Expanded PR/SC/RS with 46 individually sourced manufacturer CNPJs and direct indexed retrieval, excluding unverified paper businesses and incomplete phones.
- [x] 69 regressions passed; deployed and verified separate signed-in searches: PR 12, SC 12 and RS 19 results, all source-reviewed, active, state-correct and strictly phone-valid, with no browser errors.

## Representatives in company search
- [x] Add the segment with shared retrieval synonyms and strict name qualification in normal and partial responses.
- [x] 35 regression tests passed; deployed search and monitoring; signed-in Caxias do Sul/RS search displayed 1,328 results, all name-qualified with valid phone format and within the selected city.

## São Paulo zones
- [x] Add conditional zone selector in client searches and shared municipality/neighborhood filtering in normal and partial paths; eight tests passed and signed-in Zona Leste search returned 279 leads.

## Automatic query frequency
- [x] Update automatic monitoring/statistics refresh from three days to 24 hours, preserving user searches and authorization checks.
- [x] Five interval/cache regression tests passed; updated automatic segment aggregation deployed in search-leads.

## Bar search correction
- [x] Share expanded bar terms and exact name qualification across candidate retrieval and normal, city-scan and partial response paths.
- [x] 62 regression tests passed; search and monitoring functions deployed with expanded terms.
- [x] Signed-in Bares search in Litoral Sul SC returned 134 results on screen (previously 93), all name-qualified, active with valid phone format, within the five municipalities; two duplicate venue pairs merged without merging shared phones across different addresses.

## Litoral Sul SC
- [x] Expand lead-search city input to the five requested municipalities without a beach/neighborhood restriction.
- [x] 22 regression tests passed; search-leads deployed; signed-in UI search for Bares in Litoral Sul SC returned 93 leads covering all five municipalities, with every returned address inside the requested region.

- [x] Review excluded candidates: SP search fetched 330 candidates; name qualification, not truncation, explains most exclusions.
- [x] Expand to user-approved furniture and upholstery manufacturers while preserving name-based manufacturing qualification.
- [x] Run 19 regression tests, deploy both functions and verify expanded signed-in SP search: 1,685 leads displayed, all checked against original names, active status and complete phone format; no browser errors.

- [x] Align search and monitoring terms; remove unrelated standalone terms.
- [x] Apply product-plus-manufacturing qualification in normal, city-scan and partial searches, without changing other segments.
- [x] Correct furniture CNAE metadata and prevent broad-code qualification bypass.
- [x] Run 13 regression tests, deploy functions and verify a signed-in SP search: 34 companies, all checked against original names, active status and valid phone format.