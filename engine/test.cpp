// Native smoke tests. No Three.js, browser or test framework required.
#include <cassert>
#include "grid.hpp"

using namespace armvector;

int main() {
    const Triangle wall = {{0,-3,-3}, {0,3,-3}, {0,0,3}};
    const Point start = {-4,0,0};
    const Point goal = {4,0,0};
    const Point contactPoint = {0,0,0};
    assert(check({start, goal}, wall, 0, 3) == Intersection);
    assert(check({start, contactPoint}, wall, 1, 2) == Clear);
    assert(check({start, contactPoint}, wall, 1, 0) == Intersection);
    assert(check({start, {-0.5,0,0}}, wall, 1, 3) == Clearance);
    assert(check({start, {-2,0,0}}, wall, 1, 3) == Clear);

    // An adjacent sheet must still block the lift from the original wall.
    const Triangle second = {{0.1,-3,-3}, {0.1,3,-3}, {0.1,0,3}};
    assert(check({contactPoint, goal}, second, 1, 1) == Intersection);

    static Grid grid;
    auto clear = [&](Point a, Point b, int mask) {
        return check({a,b}, wall, 0.5, mask) == Clear;
    };
    int count = grid.search(start, goal, 1, clear);
    assert(count >= 3);
    assert(distance(grid.path[0], start) == 0);
    assert(distance(grid.path[count-1], goal) == 0);
    for (int i = 1; i < count; ++i)
        assert(clear(grid.path[i-1], grid.path[i], 0));

    // Reusing the same workspace cannot leak the previous route.
    auto blocked = [](Point, Point, int) { return false; };
    assert(grid.search(start, goal, 1, blocked) == 0);
}
