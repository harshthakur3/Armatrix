#pragma once
#include "clearance.hpp"

namespace armvector {
inline double distance(Point a, Point b) { return __builtin_sqrt(squared(a-b)); }

// One reusable workspace per planner. No heap allocation or recursion.
// The grid can be centred on the move or on the mesh for a retry.
// Cells become occupied lazily when
// their centre fails the inflated triangle check.
class Grid {
    static constexpr int side = 15;
    static constexpr int layer = side*side;
    static constexpr int count = layer*side;
    struct Cell {
        double cost, priority;
        int parent, position;
        bool closed;
    };
    Cell cells[count];
    int heap[count];
    int size;
    double step;
    Point origin, goal;

    Point point(int id) const {
        return origin + Point{double(id%side), double(id/side%side), double(id/layer)} * step;
    }

    // Indexed minimum heap. Each cell has at most one live queue entry.
    void place(int position, int id) {
        heap[position] = id;
        cells[id].position = position;
    }
    void relax(int id, int parent, double cost) {
        Cell& cell = cells[id];
        if (cost >= cell.cost) return;
        cell.cost = cost;
        cell.parent = parent;
        cell.priority = cost + distance(point(id), goal);
        int i = cell.position < 0 ? size++ : cell.position;
        while (i > 0) {
            int above = (i-1)/2;
            if (cells[heap[above]].priority <= cell.priority) break;
            place(i, heap[above]);
            i = above;
        }
        place(i, id);
    }
    int pop() {
        int first = heap[0], last = heap[--size];
        int i = 0;
        while (2*i+1 < size) {
            int child = 2*i+1;
            if (child+1 < size && cells[heap[child+1]].priority < cells[heap[child]].priority)
                ++child;
            if (cells[last].priority <= cells[heap[child]].priority) break;
            place(i, heap[child]);
            i = child;
        }
        place(i, last);
        cells[first].closed = true;
        return first;
    }

    // Trace parents backwards, then retain the farthest visible waypoint.
    // The two real weld endpoints alone can claim contact exceptions.
    template<class Clear>
    int simplify(Point start, int id, Clear clear) {
        int n = 0;
        path[n++] = goal;
        for (; id >= 0; id = cells[id].parent) path[n++] = point(id);
        path[n++] = start;
        for (int i = 0; i < n/2; ++i) {
            Point tmp = path[i];
            path[i] = path[n-1-i];
            path[n-1-i] = tmp;
        }
        int used = 1;
        for (int i = 0; i < n-1;) {
            int j = n-1;
            for (; j > i; --j) {
                int mask = (i == 0 ? 1 : 0) | (j == n-1 ? 2 : 0);
                if (clear(path[i], path[j], mask)) break;
            }
            if (j == i) return 0;
            path[used++] = path[j];
            i = j;
        }
        return used;
    }

public:
    Point path[count+2];

    // A* with Euclidean heuristic. Six axial neighbours avoid diagonal
    // corner cutting. Test edges too: thin walls may lie between free cells.
    template<class Clear>
    int search(Point start, Point finish, double spacing, Clear clear) {
        return searchAround(start, finish, (start+finish)*0.5, spacing, clear);
    }

    // A low weld inside a tall pipe can require climbing above the rim.
    // Centre the retry on the mesh so the grid includes every outer face
    // plus a layer of free space, without coarsening the local search.
    template<class Clear>
    int searchAround(Point start, Point finish, Point centre, double spacing, Clear clear) {
        goal = finish;
        step = spacing;
        origin = centre - Point{1,1,1}*(step*(side/2));
        size = 0;
        const double reach = 2.1*step;
        for (int i = 0; i < count; ++i) {
            cells[i] = {__builtin_huge_val(), 0, -1, -1, false};
            Point p = point(i);
            double d = distance(start, p);
            if (d <= reach && d > epsilon && clear(start, p, 1)) relax(i, -1, d);
        }

        const int stride[] = {1, side, layer};
        while (size) {
            int id = pop();
            Point current = point(id);
            double remaining = distance(current, goal);
            if (remaining <= reach && remaining > epsilon && clear(current, goal, 2))
                return simplify(start, id, clear);

            for (int axis : stride) {
                int coordinate = id/axis%side;
                for (int sign = -1; sign <= 1; sign += 2) {
                    if (coordinate+sign < 0 || coordinate+sign >= side) continue;
                    int next = id + sign*axis;
                    double cost = cells[id].cost + step;
                    if (cells[next].closed || cost >= cells[next].cost) continue;
                    Point p = point(next);
                    if (!clear(p, p, 0)) {
                        cells[next].closed = true;
                        continue;
                    }
                    if (clear(current, p, 0)) relax(next, id, cost);
                }
            }
        }
        return 0;
    }
};
} // namespace armvector
