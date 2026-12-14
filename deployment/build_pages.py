"""Copy the pinned Python runtime and package only modules used by the public demo."""

from pathlib import Path
from shutil import copyfile
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
frontend = root / "experiment_page"
output = frontend / "dist"
runtime = output / "pyodide"
runtime.mkdir()
for name in ("pyodide.mjs", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json", "README.md"):
    copyfile(frontend / "node_modules" / "pyodide" / name, runtime / name)
for name in ("LICENSE", "LICENSE.txt"):
    license_file = frontend / "node_modules" / "pyodide" / name
    if license_file.is_file():
        copyfile(license_file, runtime / license_file.name)

with ZipFile(output / "hec-demo.zip", "w", ZIP_DEFLATED) as archive:
    archive.write(root / "deployment/pages_runtime.py", "pages_runtime.py")
    for module in (root / "simulation").glob("*.py"):
        archive.write(module, module.relative_to(root))
    for name in ("__init__", "common", "datamate", "forecasting", "monitoring", "optimization"):
        archive.write(root / "ai" / (name + ".py"), "ai/" + name + ".py")
