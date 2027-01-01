"""Generate the official DRPDF app icon from the approved candidate C ("高亮光束").

The 1024x1024 master is produced by cand_c() in gen-logo-candidates.py, which is
loaded dynamically (the filename contains hyphens) so that the official icon and
the candidate preview never drift apart. Re-running this script reproduces the
exact same icon assets.

Outputs (relative to the project root):
  - build/icon.png       512x512 master PNG
  - electron/icon.png    512x512 master PNG (runtime window icon)
  - build/icon.ico       multi-size ICO for Windows packaging
  - qa-logo-preview.png  size preview sheet for review
"""
import importlib.util
import os

from PIL import Image, ImageDraw

S = 1024  # supersample canvas
OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.dirname(os.path.abspath(__file__))
CANDIDATES_SCRIPT = os.path.join(SCRIPTS, "gen-logo-candidates.py")


def load_cand_c():
    """Load and return the cand_c callable from gen-logo-candidates.py."""
    spec = importlib.util.spec_from_file_location("gen_logo_candidates", CANDIDATES_SCRIPT)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load candidate script: {CANDIDATES_SCRIPT}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.cand_c


def draw_icon():
    """Return the 1024x1024 RGBA master image for candidate C."""
    return load_cand_c()()


def main():
    """Render the master and write all official icon deliverables."""
    icon = draw_icon()
    if icon.size != (S, S):
        raise RuntimeError(f"Unexpected master size: {icon.size}")

    # Master 512 PNG (build/icon.png & electron/icon.png)
    icon512 = icon.resize((512, 512), Image.LANCZOS)
    for p in ("build/icon.png", "electron/icon.png"):
        icon512.save(os.path.join(OUT, p))

    # Multi-size ICO for Windows packaging
    sizes = [16, 24, 32, 48, 64, 128, 256]
    icon512.save(
        os.path.join(OUT, "build/icon.ico"),
        format="ICO",
        sizes=[(s, s) for s in sizes],
    )

    # Preview sheet for user review
    prev = Image.new("RGB", (820, 320), (245, 246, 248))
    pd = ImageDraw.Draw(prev)
    x = 30
    for s in [256, 128, 64, 48, 32]:
        im = icon.resize((s, s), Image.LANCZOS)
        prev.paste(im, (x, 32), im)
        pd.text((x, 32 + s + 10), f"{s}px", fill=(90, 90, 100))
        x += s + 34
    prev.save(os.path.join(OUT, "qa-logo-preview.png"))
    print("icon generated (candidate C · 高亮光束)")


if __name__ == "__main__":
    main()
