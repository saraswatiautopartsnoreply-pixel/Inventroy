# Single-product Spareto OE lookup

The inventory right-click action runs the supplied catalogue reader for one SKU and brand. A matching product page is previewed before any MongoDB update. Approval adds selected numbers without removing existing numbers and records the source.

The server needs Python and the Playwright browser. On Windows, from the project directory, run

```powershell
python -m pip install -r server/services/requirements-spareto.txt
python -m playwright install chromium
```

Set `SPARETO_PYTHON` to the Python executable if it differs from `python` on Windows or `python3` on Linux. The isolated browser profile and rate-limit state live in the system temporary directory. Set `SPARETO_STATE_DIR` to a private writable directory to retain them across restarts.

Spareto may request verification or refuse access. The lookup stops without changing inventory. On a local desktop development server, select **Open browser for verification** in the OE dialog. Complete any verification offered by Spareto in the separate browser window. The worker reads the matching product and closes its own tab and window afterward. Closing the dialog cancels the lookup. The browser uses an isolated profile.

Hosted servers cannot open a browser on the user's computer. **Open Spareto tab and enter numbers** opens a normal browser tab. Copy the matching product URL and OE numbers into the dialog, confirm the match, and select **Review numbers**. The app closes the tab it opened when the browser permits it. The numbers still require approval before saving.

An administrator can also open the isolated local profile from a terminal with

```powershell
python server/services/spareto_single.py --prepare "LX-61"
```

Complete the site's verification in the visible browser if offered, then close it using the terminal prompt. The server cannot complete a challenge for the user. Respect Spareto's access terms and rate limits. Hosted deployments need Python, Playwright browser dependencies and a permitted access method configured on the host. The standard Node build alone does not install them.
