# catch_youtrust

Two parts:

1. **Chrome extension** (`extension/`) – collects public company details from [youtrust.jp/companies](https://youtrust.jp/companies) and exports them as CSV. It runs in Chrome's side panel.
2. **Company directory** (`web/`) – a local web page that shows the CSV as filterable cards, with login.

# Company directory

Needs Node.js 22.13 or later; there is nothing else to install.

- **Windows 11:** double-click `run-windows11.bat`. If Node.js is missing or too old, it offers to install it. Then it starts the server and opens the page. Close the window to stop it.
- **Other Windows versions:** install Node.js, then double-click `run.bat`.
- **Linux or macOS:** run `node web/server.js` in the project folder.

The page is at <http://localhost:3000>. On the first start you create the administrator account. The page can only be reached from this computer. To use another port: `PORT=3001 node web/server.js`.

**Accounts** – administrators open **Admin** to create accounts (user or administrator), change roles, reset passwords and delete accounts. Users can browse and filter only.

**Data** – the page shows `database.csv` from the project folder. To update it, replace that file, or use **Admin → Replace data**, which keeps the previous file as `web/data/previous-companies.csv`. Set `CSV_FILE` to use a file elsewhere.

**Filters** – search text, prefecture, Tokyo ward, employees, founding year, followers, company type, and which information is available. The filters are part of the page address, so a filtered view can be bookmarked. Addresses that start with a Tokyo ward are counted as 東京都.

**Forgotten administrator password** – if no other administrator can reset it, stop the server and delete `web/data/accounts.db`. All accounts are removed and the first-start page appears again; company data is not affected.

**Tests** – `cd web && npm test`

# Chrome extension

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
