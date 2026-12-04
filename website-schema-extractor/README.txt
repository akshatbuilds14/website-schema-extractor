INSTALL & USAGE (v3.0.1)
1. Extract this ZIP file into a folder on your computer.
2. Open chrome://extensions in Google Chrome.
3. Turn on "Developer mode" in the top right corner.
4. Click "Load unpacked" and select the website-schema-extractor folder inside this ZIP.
5. Click the extension icon, paste your target URLs (one per line), and click "Start / New audit".
6. Export the CSV once completed. The CSV contains extracted JSON-LD schema snippets, Open Graph tags and canonical tags, or "NF" when not found.

Notes:
- Audits run one URL at a time in an inactive tab.
- JSON-LD is parsed as JSON and nested structures such as @graph are traversed.
- Existing CSV export columns and start/resume/stop workflow are retained.
