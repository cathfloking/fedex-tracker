# FedEx Tracker

A batch tracking dashboard for prescription shipments, inspired by OncoScan. Import an Excel workbook (.xlsx) or CSV, select the worksheet and columns, and check shipment milestones and detailed scans.

## Run locally

Requires Node.js 22 or newer.

```sh
npm ci
npm run build
npm start
```

Open http://localhost:3000. The dashboard starts with synthetic sample results.

## Connect FedEx

Register a FedEx Developer Portal project that has access to the [Track API](https://developer.fedex.com/api/en-us/catalog/track/v1/docs.html). Copy `.env.example` to `.env` and set `FEDEX_CLIENT_ID`, `FEDEX_CLIENT_SECRET`, and a strong, unique `APP_PASSWORD`. Sign in with username `tracker` and that password. Set `FEDEX_SANDBOX=true` for FedEx sandbox credentials and test numbers. Restart the server after changing configuration.

The server authenticates with OAuth and requests detailed scans in batches of up to 30 unique tracking numbers. The upload stays in browser memory and only tracking numbers are sent to the app server and FedEx. The server does not persist shipment data. For operational use, run the service behind HTTPS with organization-approved access controls and handle downloaded reports under your organization's data policy.

## Spreadsheet and results

Use one row per prescription and tracking number, with up to 1,000 shipment rows in a file up to 5 MB. Store identifier columns as text in Excel to protect leading zeros and long numbers. Column names such as `Prescription Number` and `FedEx Tracking Number` are auto-detected and can be changed after upload. Repeated tracking numbers are looked up once and mapped back to every matching prescription row.

**Received by FedEx** uses the earliest dated pickup or drop-off scan when available, with actual pickup as a fallback. **Actual ship date and time** appears in the details when FedEx supplies it. **Delivered** uses FedEx's actual delivery timestamp or a delivery scan. These fields exclude label creation and estimates. Delivery means carrier-reported delivery and does not establish who received the package. Times keep any offset supplied by FedEx. Open a row to view its detailed scan history, or export the shipment results and scans to CSV.

## Manual tracking without a FedEx API account

Import a spreadsheet and choose **Prepare manual tracking**. Open the tracking number on FedEx, expand **Travel history**, and copy the dated scans. Open the row's tracking details in the tracker, paste the text, and choose **Import scans**. Compare the resulting timestamps against FedEx. The app shares the imported scans across prescription rows with the same tracking number.

The importer expects US English date headings (for example, `Monday, 12/7/26`) and AM/PM times. It preserves the displayed scan times without assigning a time-zone offset. Copy travel history only. Pasted text is processed in the browser and the session clears on reload, so export your results before closing the app.

## Capture FedEx travel history with Chrome or Edge

1. Download and unzip this branch's source.
2. Open `chrome://extensions` or `edge://extensions`. Turn on **Developer mode**, select **Load unpacked**, and choose the extracted `browser-extension` folder.
3. Reload the tracker preview (or open the app on `http://localhost:3000`). Import a spreadsheet and select **Prepare manual tracking**.
4. Open a shipment's details and click **Capture from FedEx**. The extension opens the public tracking page in a background tab, clicks **View more details** if needed, and expands **Travel History**, and returns the visible dated scans for that tracking number. Imported scans are immediately added to Shipment results. **Done** closes the details.
5. Use **Capture pending shipments** to check each remaining unique tracking number in order. The tracker reports progress and pauses on the first error. **Stop after current** finishes the current shipment and leaves remaining shipments pending.
6. Review the imported timestamps and export the report before refreshing or closing the tracker. If FedEx needs interaction or its page layout prevents capture, the FedEx tab stays open and the paste workflow remains available.

The extension uses Chrome or Edge's tab scripting permission for `www.fedex.com`. Capture starts only upon request from the tracker preview or the local app on port 3000. The extension receives the tracking number, with scan history returned locally to the dashboard. To use another dashboard origin, update both `externally_connectable.matches` in `browser-extension/manifest.json` and `dashboardOrigins` in `browser-extension/capture.js`.

## Transit days and duplicate tracking numbers

Each unique tracking number is checked once per import workflow. Spaces and hyphens in tracking numbers are ignored when matching duplicates. All matching rows retain their prescription identifiers and receive the same scan details. The results footer shows the count of unique numbers and duplicate rows when duplicates are present.

Transit days run from FedEx's actual ship date, or the first acceptance scan when no ship date is available, through carrier-reported delivery. The app counts calendar date changes using the dates displayed by FedEx. The ship date is day zero. Business days count Monday through Friday and include Saturday when delivery occurs that day. Holidays follow the weekday rule. For example, Thursday to Saturday delivery is two calendar days and two business days, while Friday to Monday is three calendar days and one business day.

The table and CSV show both counts. The shipment details and CSV show the start date source. Counts are blank until both dates are available and chronological.

FedEx may show an older tracking ID summary with a ship date and delivery timestamp in place of Travel History. The tracker imports the dates shown by FedEx and uses them for transit calculations. It leaves the acceptance scan blank when the summary does not provide one. The extension closes the FedEx tab it opened after a successful capture and leaves it open if capture fails.

When FedEx explicitly reports that it cannot find a tracking number, the tracker marks all matching rows **Tracking number not found** under **Needs review**, then continues the batch. Shipment dates remain blank and the CSV includes a note to check the number with the shipper.

A tracking cell can contain multiple numbers separated by commas, semicolons, pipes, or line breaks. Whitespace-separated lists also work when each item is a full tracking number. The tracker expands a split fill into adjacent shipment rows with the same prescription number and checks each distinct tracking number once. The CSV includes one row per shipment.

**Shipping service** appears in the table, tracking details, and CSV when FedEx supplies it. Browser Capture reads the **Service** field from **Services**, including when that section appears under **Shipment Facts**, and imports the available scan history even if the service field is absent.

## Production hosting

Build the browser-based production site with `npm ci` and `npm run build:site` (requires the `zip` command). The output in `dist/` includes the public site and a browser extension ZIP. The production site processes the spreadsheet and generates reports in the browser. The extension sends tracking numbers to FedEx and returns the visible shipment details to the tracker. The hosted version uses browser capture and paste workflows. The separate Node.js setup above supports the optional FedEx API integration.

Install the production extension by unzipping its download, turning on **Developer mode** in `chrome://extensions` or `edge://extensions`, and selecting the extracted folder with **Load unpacked**. The extension allows the exact origins listed in both its manifest and capture script.
