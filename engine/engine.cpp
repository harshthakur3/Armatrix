#include "clearance.hpp"

// WebAssembly boundary. Keep the geometry API usable by native C++ callers.
extern "C" int checkFace(double x, double y, double z, double u, double v, double w,
                         double ax, double ay, double az, double bx, double by, double bz,
                         double cx, double cy, double cz, double radius, int mask) {
    return armvector::check({{x,y,z}, {u,v,w}}, {{ax,ay,az}, {bx,by,bz}, {cx,cy,cz}}, radius, mask);
}
