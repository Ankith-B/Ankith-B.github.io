# Traced

Every number in your paper, linked to the line it came from. A free, private, in-browser tool for researchers who build models, meta-analyses or parameter tables.

You log each input (quantity, value, source DOI/PMID, where in the source, what evidence you have). Traced looks the number up in the cited abstract and, for open-access papers, the full text, via Europe PMC and Crossref. It flags:

* a value you marked "read in full text" or "abstract only" that it cannot find;
* a number that appears but with little of your quantity's wording nearby (a number can be right for the wrong reason);
* retracted papers;
* identifiers it cannot recognise.

Export CSV, Markdown, LaTeX or JSON for a supplement, and copy an auto-generated methods paragraph summarising how many inputs were read in full text, abstract only, assumed, and so on.

## Privacy
No accounts, no analytics, no ads, no server. The ledger lives in your browser's local storage. The only network requests go to `www.ebi.ac.uk/europepmc` and `api.crossref.org`, for the identifiers you enter. A "share link" encodes the table itself in the URL fragment, which is never sent to any server.

## Run it
Open `index.html` in a browser. There is no build step and no dependency. To publish, upload this folder to any static host (GitHub Pages, Netlify drop, a university web space).

## Test it
    node test.js          # 28 unit tests of the matching, flags, import/export logic
    node net.test.js      # live checks against Europe PMC (needs internet; the full-text service is sometimes slow)

## Limits, stated plainly
* It cannot read paywalled full text, image tables, or supplements. "Not found" means not found in the text it could reach.
* Europe PMC's full-text endpoint can take 20-60 seconds or fail. Abstract results appear first; press Recheck for full text later.
* A match is evidence, not proof. Traced never changes the evidence level you set.
* Numbers are matched as text (including percent and fraction forms). Rounded values, ranges and numbers given only in words are missed.
* Retraction detection relies on Europe PMC's publication-type flag and Crossref's update metadata, and can miss cases.

## Files
`lib.js` pure logic (browser and Node) · `net.js` Europe PMC and Crossref calls · `app.js` interface · `index.html`, `style.css` · `config.js` optional footer links (repository, feedback) · `test.js`, `net.test.js`.

Licence: MIT.
