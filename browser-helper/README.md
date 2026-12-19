# Saraswati OE Helper

This optional Chrome/Edge extension opens a Spareto tab for the selected SKU, reads the matching product's OE Numbers section, and closes the tab. It waits for normal site verification when required. It stops on access denial or timeout.

The extension is restricted to Spareto and the configured Saraswati inventory origin. It sends the selected SKU and brand to the Spareto tab workflow and returns the matching product URL and OE numbers to the inventory page. The inventory user reviews and approves changes before MongoDB is updated.

## Install

1. Extract the downloaded ZIP into a permanent folder.
2. Open chrome://extensions or edge://extensions.
3. Enable Developer mode and choose Load unpacked.
4. Select the folder containing manifest.json and refresh inventory.

The extension must be installed separately in each user's browser profile. Browser policies may restrict unpacked extensions. If installation is unavailable, use the manual entry option.

## Development

The helper also supports localhost:5173 and 127.0.0.1:5173. Run the local integration test with Python Playwright and Chromium installed.

```powershell
python browser-helper/test_helper.py
```
