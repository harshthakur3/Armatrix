# Armvector Engine

This C++17 library works in STL coordinates expressed in millimetres.
Armatrix owns loading and indexing the triangles. The engine checks finite
segments against candidates. The renderer's camera and up axis never enter
these calculations.

## Native tests

Run from this directory using GCC or Clang. The test executable exits
successfully when all assertions pass.

```sh
g++ -std=c++17 -Wall -Wextra -pedantic test.cpp -o engine-test
./engine-test
```

## Development

Edit this folder, then copy the sources into Armatrix/engine for a pinned
snapshot. From the Armatrix root run the following with Zig 0.14.1 on PATH
(or set ZIG to the compiler executable).

```sh
python engine/build.py frontend/src/lib/armvector.wasm
npm --prefix frontend test
```

The checked-in binary keeps Vite builds independent of a C++ toolchain.
Tests load that same binary. Keep browser glue in engine.cpp and geometry
in standalone headers. Use double precision and squared distances internally.

## Contact model

The effective radius is torch radius plus margin. A face touching an actual
weld endpoint within 0.001 mm permits lift-off or approach over two radii.
The centre line is checked independently, even during lift-off. Nearby
non-contact faces get no exemption. A path along a face is blocked.
Zero radius checks intersections only. Solid classification uses a parity
heuristic and assumes closed, non-overlapping shells. Gaps, self-intersections
and inconsistent STL topology can produce unreliable results. This is a
geometric preview and cannot certify robot motion.

## Detours

Grid::search uses a 15 x 15 x 15 workspace centred on the direct segment.
The browser supplies a spacing based on the mesh extent and tool radius.
If a local search fails, searchAround can centre the same workspace on the
mesh bounds so the outer layer clears tall obstacles such as a pipe rim.
With positive clearance the caller can retry at 1.1 times the spacing
to sample different approach angles. Robot-side limits are convex
half-spaces enforced by the host predicate during search and verification.
A* uses six neighbours, actual endpoint connections and a Euclidean
heuristic. The occupancy test and each edge use the same clearance predicate.
Grid::simplify skips points only when the resulting segment passes.
The host copies and rechecks the result. A zero count means the bounded
search found no verified path. Coarse cells can miss narrow passages.

## Browser integration

Armatrix sends the mesh BVH to a worker and instantiates the WebAssembly
module there. The worker provides clearSegment, which calls checkFace on
candidate triangles. Each findPath call overwrites the previous waypoint
buffer. Copy the returned count of XYZ triples before the next call.

The application caches directed routes by endpoint pair within one mesh,
scale and effective radius. Its ordering algorithms use the resulting
lengths. Unavailable edges cost infinity. Keep the weld job separate from
these transient predictions. Tests in frontend/test/clearance.test.js
exercise the compiled interface against a real bracket.
