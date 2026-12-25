"""Build with Zig 0.14.1. No compiler or runtime dependencies in the web app."""
from pathlib import Path
import os
import subprocess
import sys

source = Path(__file__).resolve().parent
output = Path(sys.argv[1]).resolve()
subprocess.run([
    os.getenv("ZIG", "zig"), "c++", "-target", "wasm32-freestanding", "-std=c++17",
    "-O3", "-nostdlib", "-fno-exceptions", "-fno-rtti", "-Wl,--no-entry",
    "-Wl,--export=checkFace", "-Wl,--export=findPath", "-Wl,--export=waypoints",
    "-Wl,--strip-all", "engine.cpp", "-o", str(output)
], cwd=source, check=True)
