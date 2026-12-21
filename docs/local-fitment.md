# Local Fitment

Local Fitment stores vehicle applications in the MongoDB `local_fitments` collection. It leaves product documents unchanged.

Open **Local Fitment** in the Stock navigation and search for an exact SKU, or right-click a product in Inventory and choose **Local Fitment**. The product alternatives dialog also offers the action. SKU matching ignores case and surrounding whitespace and preserves punctuation.

The Local Fitment search also accepts brand, category, vehicle model and chassis terms. Inventory search includes linked fitments. Terms match without regard to case or punctuation, so **MEYLE (209.372)** and **meyle 209372** both work. Combined terms are checked against the same vehicle application and linked product. Select **View fitments** to see the product's complete SKU fitment list.

For existing databases, build the fitment search tokens once with

~~~powershell
node scripts/index-local-fitment-search.js
node scripts/index-local-fitment-search.js --apply
~~~

The first command previews the configured database. The second adds search tokens in batches. New imports and edits maintain them automatically. Searches also check unindexed records until backfilling finishes.

Admins can select **Edit fitments** below the results, edit fields or mark individual rows for deletion, and select **Save changes**. **Cancel** discards unsaved changes. Changes apply to the current results page. If another admin changed a row first, refresh the results before retrying.

Admins can import a UTF-8 CSV from the Local Fitment page. The required headers are `SKU,Make,Model,Year,Chassis,KW,HP,CCM`. Year, chassis and engine measurements are retained as text so ranges and catalogue notation survive import. The browser validates and streams the file, then uploads 500 rows per request. There is no fixed row limit. The progress panel supports pausing. Select the same file again after an interruption to resume from the last acknowledged batch on that browser. Keep the page open during an active import. Temporary failures are retried automatically. Imports skip identical applications and leave existing applications intact.

New applications are stored as compact tuples grouped by SKU in up to 16 buckets. Repeated uploads use set semantics to avoid duplicate tuples. Existing individual fitment documents remain readable and are checked before adding new rows. Products and their stock are unchanged. The collection uses its existing SKU/hash index; no extra per-row timestamps or filenames are stored for compact entries.

To preview or import a file from the command line, run

```powershell
node scripts/import-local-fitments.js "C:\path\fitments.csv"
node scripts/import-local-fitments.js "C:\path\fitments.csv" --apply
```

The command-line importer also streams and processes batches. Re-running after an interruption is safe because duplicate applications are skipped. The second command writes to the database configured in `MONGODB_URI`. Check the printed database name before using it against a shared environment. Catalogue applications should be verified against the vehicle's exact configuration.
