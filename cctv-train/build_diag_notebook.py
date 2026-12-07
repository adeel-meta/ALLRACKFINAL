#!/usr/bin/env python3
"""Build a minimal diagnostic notebook: list /kaggle/input to see whether
the cam04-frames dataset actually mounts, and where."""
import nbformat as nbf

nb = nbf.v4.new_notebook()
nb.metadata = {
    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
    "language_info": {"name": "python", "version": "3.10.0"},
}
nb.cells = [
    nbf.v4.new_markdown_cell("# Diagnostic: is the cam04-frames dataset mounted?"),
    nbf.v4.new_code_cell("""import os, glob
print("kaggle/input contents:", os.listdir("/kaggle/input") if os.path.exists("/kaggle/input") else "NO /kaggle/input")
for cand in ("/kaggle/input/cam04-frames", "/kaggle/input/adeelumer123-cam04-frames"):
    print(cand, "exists:", os.path.exists(cand))
    if os.path.exists(cand):
        items = os.listdir(cand)
        print("  entries:", len(items), "sample:", items[:5])
        print("  jpgs (recursive):", len(glob.glob(os.path.join(cand, "**", "*.jpg"), recursive=True)))
        print("  zips:", glob.glob(os.path.join(cand, "*.zip")))
"""),
]
out = "/home/hatch/workspace/all-rack/cctv-train/kaggle-pkg/diag-input.ipynb"
nbf.write(nb, out)
print("wrote", out)
