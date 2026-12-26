# catch_youtrust

A Chrome extension that collects public company details from [youtrust.jp/companies](https://youtrust.jp/companies) and exports them as CSV. It runs in Chrome's side panel.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Click the extension's toolbar icon to open the side panel.

Requires Chrome 116 or later. There is no build step.

## Use

**Single company** – paste a company page URL, press **Extract**, then **Export CSV**. Companies you extract one after another are collected into the same CSV until you press **Clear**.

**All companies** – press **Start**. The extension:

1. opens the company list in a tab and scrolls until every company is loaded. Keep that tab in front during this step; Chrome does not load more items in a tab that is not on screen;
2. visits every company page in background tabs and reads the details.

Keep the side panel open while it runs. Results are saved as it goes, so after **Stop**, a closed panel or a browser restart, **Resume** continues with the remaining and failed companies. **Export CSV** also works part-way through.

- **Tabs at once** – how many company pages are open at the same time. Lower it if pages start failing.
- **Limit** – only process the first N companies, useful for a trial run.

## CSV

UTF-8 with BOM, so Excel shows Japanese text correctly. Columns:

Company Name, Title, Website Link, Address, Number of Followers, Representative's Name, Number of Employees, Date of Establishment, X (Twitter), Facebook, note, Other Social Links, Logo Image, YOUTRUST Page

A cell is empty when the company has not published that item. Text that starts with `=`, `+`, `-` or `@` gets a leading `'` so that Excel does not run it as a formula.

## Code

| File | Purpose |
| --- | --- |
| `extension/page-scripts.js` | Functions that run inside YOUTRUST pages. If the site's layout changes, fix it here. |
| `extension/scraper.js` | Tabs, scrolling, retries and parallel visits |
| `extension/sidepanel.*` | Control panel and saved results |
| `extension/csv.js` | CSV columns and formatting |
