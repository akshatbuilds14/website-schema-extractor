INSTALL & USAGE (v3.0.3)
1. Extract this ZIP file into a folder on your computer.
2. Open chrome://extensions in Google Chrome.
3. Turn on "Developer mode" in the top right corner.
4. Click "Load unpacked" and select the website-schema-extractor folder inside this ZIP.
5. Click the extension icon, paste your target URLs (one per line), and click "Start / New audit".
6. Export the CSV once completed. The CSV contains extracted JSON-LD schema snippets, Open Graph tags and canonical tags, or "NF" when not found. "INVALID" means the page has broken JSON-LD, "ERROR" means the page could not be loaded or scanned, and "TIMEOUT" means the page took too long (over 30 seconds) and was skipped so the audit could continue.

Notes:
- Audits run one URL at a time in an inactive tab.
- JSON-LD is parsed as JSON and nested structures such as @graph are traversed.
- Existing CSV export columns and start/resume/stop workflow are retained.
- Restaurant, Hotel, Bakery, Pharmacy, NGO, School and other LocalBusiness/Organization subtypes are recognised.
- Stop then Resume continues the audit from where it stopped, keeping results collected so far.
