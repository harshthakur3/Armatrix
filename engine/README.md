# Armvector Engine

Armvector is a C++17 library for planning **non-welding travel between welds**.
It checks whether a straight move clears the part and searches for a detour
when the part gets in the way. Armatrix runs the engine as WebAssembly in
a browser worker. All engine coordinates use the original STL frame in millimetres.

## How a move gets planned

Imagine two circular welds at the base of a pipe, one outside and one inside.
The shortest line between them crosses the pipe wall. The planner checks
that line first, then searches for a path that lifts the torch above the rim,
crosses the wall and descends to the next weld.

1. Armatrix takes the trimmed end of one weld and the trimmed start of the next. A closed loop exits at its entry point.
2. Armatrix finds nearby STL triangles. C++ checks the move against each candidate for contact and clearance.
3. If the direct move passes, Armatrix keeps it. Otherwise C++ searches a 3D grid and simplifies the detour.
4. Armatrix rechecks every returned segment. It uses the verified waypoint distances for the overlay, travel totals and seam ordering.

A failed search marks the move **unavailable**. It does not prove that every possible route is blocked.

## Algorithms in the C++ engine

### 1. Collision and clearance checks

[clearance.hpp](clearance.hpp) answers two different questions. Does the
travel line touch the part? If it misses, is there enough room for the torch?

| Algorithm | How it works | Why it matters |
| --- | --- | --- |
| Finite segment–triangle intersection | Intersect the travel segment with the triangle's plane and check whether the crossing lies inside the triangle. | Detects a move through a gusset while ignoring a crossing beyond the destination. |
| Point–triangle distance | Project the point onto the face. If the projection falls outside, measure to the nearest edge. | Finds the closest surface to a weld endpoint or grid cell, including corners. |
| Segment–segment distance | Compare the closest points on two finite segments and check their endpoints. | Catches a torch passing close to an edge halfway through a move, even when both ends are clear. |
| Segment–triangle distance | Combine the crossing test, endpoint distances and distances to all three edges. | Finds the smallest gap along the whole move, including coplanar contact. |
| Radius-based clearance | Compare squared distance with the squared sum of torch radius and safety margin. | Flags near misses without building a larger copy of the STL. |
| Endpoint contact rules | Allow limited departure and arrival contact only on faces touching the intended weld endpoints. | Lets the torch leave a weld while still checking nearby obstacles. |

**Example.** A torch radius of 5 mm plus a margin of 2 mm requires 7 mm of
clearance. A path passing 6 mm from a plate fails even if its centre line
never crosses the plate. With both settings at zero, only contact and
intersection checks apply.

The endpoint tolerance is 0.001 mm. For an incident face, the full-radius
test can start up to two radii from the endpoint, capped at 49% of the
segment length per end. The centre line has its own shorter contact
tolerance. Interior waypoints get no exemption. Travelling along a face
remains blocked.

### 2. Finding and shortening detours

[grid.hpp](grid.hpp) searches a fixed **15 × 15 × 15 grid** with 3,375 cells.
The caller supplies a function that checks whether a segment is clear.

| Algorithm | How it works | Why it matters |
| --- | --- | --- |
| Lazy occupancy checks | Test candidate cell centres as the search reaches them. | Avoids checking every cell against the mesh in advance. |
| A* with a Euclidean heuristic | Prioritize distance travelled so far plus straight-line distance to the goal. | Explores promising paths around a plate or pipe first. |
| Indexed binary min-heap | Keep one queue entry per candidate cell and update its priority when a cheaper path appears. | Quickly selects the next cell and bounds queue memory. |
| Six-neighbour expansion | Step along ±X, ±Y or ±Z and check each connecting segment. | Prevents diagonal corner cutting and detects thin walls between free cells. |
| Endpoint connections | Test nearby grid cells against the actual weld endpoints within 2.1 grid spacings. | Keeps the original weld coordinates instead of snapping the torch to a grid point. |
| Parent tracing and line-of-sight simplification | Trace the route backwards, then skip to the farthest visible waypoint from each retained point. | Removes unnecessary turns while checking every proposed shortcut. |

**Why the pipe needs a second search.** A grid centred between two low
welds may end below the rim. Armatrix first calls the engine with the move
midpoint, then retries around the mesh centre if needed. With positive
clearance, a final retry uses 1.1 times the original spacing to sample
different approach angles. The required clearance stays the same.

The grid is bounded. It can miss narrow openings, and a verified detour
may be longer than the shortest continuous path.

## Algorithms supplied by Armatrix

These run in JavaScript alongside the C++ module. This division lets the
viewer and planner share the mesh index and keeps the C++ library independent
of Three.js.

| Algorithm or rule | What it contributes | Armatrix file |
| --- | --- | --- |
| Bounding volume hierarchy (BVH) and finite raycasting | Skip distant groups of triangles and detect direct crossings quickly. | `frontend/src/lib/clearance.js` |
| Bidirectional ray parity | Detect a segment inside a closed solid even when it touches the boundary only at its endpoints. This heuristic assumes closed, non-overlapping shells. | `frontend/src/lib/clearance.js` |
| Robot-side half-space constraints | Keep detours on the selected STL side of the farther endpoint. Horizontal approaches also stay at or above the lower endpoint. | `frontend/src/lib/clearance.js` |
| Directed route cache | Reuse verified lengths and waypoints for repeated endpoint pairs. Mesh, scale, clearance and approach settings determine when results can be reused. | `frontend/src/lib/clearance.js`, `travel.worker.js` |
| Held–Karp dynamic programming | For up to 16 seams, find the cheapest complete order using the available verified moves. Unavailable moves cost infinity. | `frontend/src/lib/seamOrder.js` |
| Multi-start nearest neighbour | For larger plans, try several starting seams and compare candidate orders with the current sequence. | `frontend/src/lib/seamOrder.js` |
| Direction optimization | When requested, consider reversing open welds. For a fixed candidate order, dynamic programming accounts for how each direction affects the next move. | `frontend/src/lib/seamOrder.js` |

For the sample L-bracket, **+X with Z up** keeps travel on the open side
of the upright plate. This can favour a longer route above the triangular
rib when the shorter route behind the plate is unsuitable. The setting
uses STL axes regardless of the camera angle.

> **Scope.** This is a geometric preview of travel against the loaded STL.
> It cannot certify robot motion. Check arm reach, joint limits, fixtures,
> self-collision and actual torch geometry separately. Travel waypoints
> remain separate from exported weld paths.

## Contributor guide

### Where to start

| File | Responsibility |
| --- | --- |
| [clearance.hpp](clearance.hpp) | Vector math, distance calculations and the per-face contact policy |
| [grid.hpp](grid.hpp) | Search workspace, priority queue, A* and shortcut checks |
| [engine.cpp](engine.cpp) | WebAssembly interface between the browser and C++ |
| [test.cpp](test.cpp) | Native assertions for geometry, detours and a blocked search |
| [build.py](build.py) | Compile the WebAssembly module with Zig |

### Native tests

Run from this directory with GCC or Clang. A successful run exits silently.

```sh
g++ -std=c++17 -Wall -Wextra -pedantic test.cpp -o engine-test
./engine-test
```

### Build and test the browser integration

Keep the snapshot in `Armatrix/engine/` in sync with the standalone engine
before rebuilding. From the Armatrix repository root, use Zig 0.14.1 on
PATH or set `ZIG` to its executable.

```sh
python engine/build.py frontend/src/lib/armvector.wasm
npm --prefix frontend test
```

Armatrix ships the compiled binary with the frontend. Its integration tests
in `frontend/test/clearance.test.js` load that binary and use the real
bracket and pipe fixtures. Rebuild after C++ changes so the tests exercise
the updated engine.

### WebAssembly interface

- `checkFace` checks one segment against one triangle. It returns 0 for clear, 1 for insufficient clearance and 2 for intersection.
- `findPath` searches around a supplied centre and returns the waypoint count. Zero means this search found no verified route.
- `clearSegment` is the callback the host provides. Mask bit 0 permits departure contact and bit 1 permits arrival contact.
- `waypoints` returns the address of consecutive XYZ triples in double precision. Copy the result before calling `findPath` again because the grid reuses its buffer.
