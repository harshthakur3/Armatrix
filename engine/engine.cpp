#include "grid.hpp"

// WebAssembly boundary. Keep the geometry API usable by native C++ callers.
extern "C" int checkFace(double x, double y, double z, double u, double v, double w,
                         double ax, double ay, double az, double bx, double by, double bz,
                         double cx, double cy, double cz, double radius, int mask) {
    return armvector::check({{x,y,z}, {u,v,w}}, {{ax,ay,az}, {bx,by,bz}, {cx,cy,cz}}, radius, mask);
}

// The host owns the BVH. Reuse the same clearance predicate during search
// and simplification so the grid cannot silently weaken the contact rules.
extern "C" __attribute__((import_module("env"), import_name("clearSegment")))
int clearSegment(double, double, double, double, double, double, int);

static armvector::Grid grid;
extern "C" int findPath(double x, double y, double z, double u, double v, double w,
                        double spacing, double cx, double cy, double cz) {
    return grid.searchAround({x,y,z}, {u,v,w}, {cx,cy,cz}, spacing,
        [](armvector::Point a, armvector::Point b, int mask) {
            return clearSegment(a.x, a.y, a.z, b.x, b.y, b.z, mask);
        });
}

// The host copies this buffer before requesting another route.
extern "C" const armvector::Point* waypoints() { return grid.path; }
