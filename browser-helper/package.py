from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent
output = root.parent / "public" / "downloads" / "saraswati-oe-helper.zip"
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, "w", ZIP_DEFLATED) as archive:
    for name in ("manifest.json", "background.js", "inventory.js", "spareto.js", "README.md"):
        archive.write(root / name, name)
print(output)
