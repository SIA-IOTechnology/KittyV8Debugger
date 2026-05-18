#!/usr/bin/env python3

from __future__ import annotations

import runpy
import sys
from pathlib import Path
from typing import Optional


def _find_framework_root(start: Path) -> Optional[Path]:
    for p in (start, *start.parents):
        if (p / "core" / "framework" / "framework.py").is_file():
            return p
    return None


def main() -> None:
    here = Path(__file__).resolve()
    src_dir = here.parent

    fw = _find_framework_root(here)
    if fw is not None:
        canon = fw / "interfaces" / "kittyv8" / "core.py"
        if canon.is_file():
            runpy.run_path(str(canon), run_name="__main__")
            return

    bundled = src_dir / "core.py"
    if bundled.is_file():
        runpy.run_path(str(bundled), run_name="__main__")
        return

    print(
        "KittyV8: core not found. In a monorepo, expected interfaces/kittyv8/core.py; "
        f"otherwise bundled {bundled} is missing.",
        file=sys.stderr,
    )
    raise SystemExit(1)


if __name__ == "__main__":
    main()
