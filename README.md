# Rx Tracker

Rx Tracker is a browser-based FedEx shipment dashboard for pharmacy teams. Import a prescription shipment spreadsheet, look up tracking numbers, and export shipment status, pickup and delivery timestamps, shipping service, and transit days.

[Open the production tracker](https://rx-shipment-tracker.adaptablewalrus6.chatgpt.site/)

## Get started

1. Open the production site in Chrome or Edge and select **Download the Chrome or Edge extension**.
2. Unzip the download. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the extracted folder containing `manifest.json`. The production extension is **v0.3.0**.
3. In the tracker, choose an Excel workbook (`.xlsx`) or CSV. Select the worksheet, header row, prescription number column, and FedEx tracking number column. Select **Prepare manual tracking**.
4. Select **Capture pending shipments** for a batch or open a row and choose **Capture from FedEx** for a single shipment.
5. Review the results and select **Export CSV** before refreshing or closing the tracker. The current run stays in browser memory.

## Import and capture

Use up to 1,000 spreadsheet rows per worksheet and files up to 5 MB. Example headers are `Prescription Number` and `FedEx Tracking Number`. Keep both identifier columns as text in Excel to preserve leading zeros and avoid rounding long tracking numbers. When opening the exported CSV in a spreadsheet program, import the identifier columns as text there as well.

For split fills, put multiple tracking numbers in the same cell separated by commas, semicolons, pipes, or line breaks. The tracker creates one shipment row per number and carries the prescription number forward. Across the import, each unique tracking number is checked once and the result is shared with all matching rows.

The extension opens FedEx in a background tab, expands shipment details when necessary, and reads the visible travel history and shipping service. Successful captures close the tab. Batch captures wait three seconds between lookups. If FedEx returns a not-found response, the tracker marks the matching rows **FedEx lookup unconfirmed** under **Needs review**. Two consecutive not-found responses pause the batch for 30 seconds. The countdown shows when you can continue. When it ends, select **Capture pending shipments** to resume manually or open an unconfirmed row and select **Retry FedEx lookup**. Other capture errors pause the batch and can leave the tab open for inspection. **Stop after current** finishes the current lookup before pausing.

### Paste Travel History manually

Open a tracking number on FedEx, expand **Travel History**, and copy the dated scans. Open the shipment row in Rx Tracker, paste the text, and choose **Import scans**. The paste importer supports US English date headings such as `Monday, 12/7/26` and AM/PM times. This workflow is available without the extension.

## How to read the results

| Field | Meaning |
| --- | --- |
| Received by FedEx | The first recognized pickup or drop-off scan. A label-created event does not qualify. |
| Actual ship date and time | The carrier's reported ship date or time, when supplied. An older tracking summary can provide a ship date without a time or acceptance scan. |
| Delivered | FedEx's actual delivery timestamp or delivery scan. This is carrier-reported delivery. Confirming who received the package requires separate proof of delivery. |
| Shipping service | The FedEx service level when provided, such as FedEx 2Day or FedEx Priority Overnight. |
| Calendar days | The difference between the carrier's displayed ship and delivery dates. The ship date is day zero, using FedEx acceptance when the actual ship date is unavailable. |
| Business days | Monday through Friday, plus Saturday when FedEx delivered on Saturday. Holidays follow the weekday rule. Friday to Monday is three calendar days and one business day. |

Open a row to see the available scans and the source used to calculate transit days. Missing dates leave the duration blank. The CSV includes one row per shipment, with available tracking details and review notes.

## Release status and data handling

The first production release is live on ChatGPT Sites and accessible without sign-in. Automated capture uses the Chrome or Edge extension and depends on FedEx's public tracking page. The separate FedEx Track API integration is available for local or server configuration.

In the hosted workflow, the spreadsheet and prescription-to-tracking mapping stay in the browser. The extension sends only the tracking number to FedEx and returns the visible shipment details to the tracker. The site has no persistent shipment store. CSV exports are saved to your device.

Development happens on GitHub. [First production release PR](https://github.com/cathfloking/fedex-tracker/pull/1)

## Develop locally

Requires Node.js 22 or newer.

```sh
npm ci
npm run build
npm start
```

Open http://localhost:3000. The dashboard starts at spreadsheet import. Choose **Light**, **Dark**, or **Auto** in the header. Auto follows your device, and the tracker remembers your choice. For local automated capture, load the repository's `browser-extension` folder in Chrome or Edge. New dashboard origins must be added to both `externally_connectable.matches` in `browser-extension/manifest.json` and `dashboardOrigins` in `browser-extension/capture.js`.

Build the hosted static site with `npm run build:site` (requires `zip`). It produces the site and extension ZIP in `dist/`. The ChatGPT Sites project configuration is in `.openai/hosting.json`.

### Optional FedEx Track API

Register a FedEx Developer Portal project with [Track API](https://developer.fedex.com/api/en-us/catalog/track/v1/docs.html) access. Copy `.env.example` to `.env`, set `FEDEX_CLIENT_ID`, `FEDEX_CLIENT_SECRET`, and `APP_PASSWORD`, then restart the Node.js server. Sign in with username `tracker` and that password. Set `FEDEX_SANDBOX=true` for sandbox credentials and test numbers. The server keeps the credentials server-side and sends unique tracking numbers to FedEx in batches of up to 30.
