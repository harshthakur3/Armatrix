#pragma once

// All coordinates are in the original STL frame, converted to millimetres.
// The caller supplies candidate triangles from its spatial index.
namespace armvector {
struct Point {
    double x, y, z;
    Point operator+(Point b) const { return {x+b.x, y+b.y, z+b.z}; }
    Point operator-(Point b) const { return {x-b.x, y-b.y, z-b.z}; }
    Point operator*(double k) const { return {x*k, y*k, z*k}; }
};

inline double dot(Point a, Point b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
inline Point cross(Point a, Point b) {
    return {a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x};
}
inline double squared(Point v) { return dot(v, v); }
inline double smaller(double a, double b) { return a < b ? a : b; }
inline double clamp(double t) { return t < 0 ? 0 : (t > 1 ? 1 : t); }

struct Segment {
    Point a, b;
    double distanceSquared(Point p) const {
        Point d = b-a;
        double t = squared(d) ? clamp(dot(p-a, d) / squared(d)) : 0;
        return squared(p - (a + d*t));
    }

    double distanceSquared(Segment other) const {
        // Boundary minima include parallel and zero-length segments.
        double best = smaller(distanceSquared(other.a), distanceSquared(other.b));
        best = smaller(best, smaller(other.distanceSquared(a), other.distanceSquared(b)));
        Point u = b-a, v = other.b-other.a, offset = other.a-a;
        Point normal = cross(u, v);
        double denominator = squared(normal);
        if (!denominator) return best;
        double s = dot(cross(offset, v), normal) / denominator;
        double t = dot(cross(offset, u), normal) / denominator;
        if (s < 0 || s > 1 || t < 0 || t > 1) return best;
        return smaller(best, squared(u*s - v*t - offset));
    }
};

struct Triangle {
    Point a, b, c;
    bool projectsInside(Point p, Point normal) const {
        return dot(cross(b-a, p-a), normal) >= 0 &&
               dot(cross(c-b, p-b), normal) >= 0 &&
               dot(cross(a-c, p-c), normal) >= 0;
    }
    double distanceSquared(Point p) const {
        Point normal = cross(b-a, c-a);
        if (squared(normal) && projectsInside(p, normal)) {
            double height = dot(p-a, normal);
            return height*height / squared(normal);
        }
        return smaller(Segment{a,b}.distanceSquared(p),
            smaller(Segment{b,c}.distanceSquared(p), Segment{c,a}.distanceSquared(p)));
    }
    double distanceSquared(Segment path) const {
        // The closest pair is a face crossing, an endpoint against the
        // triangle, or a pair of points on the path and a triangle edge.
        Point normal = cross(b-a, c-a);
        Point direction = path.b-path.a;
        double denominator = dot(direction, normal);
        if (denominator) {
            double t = dot(a-path.a, normal) / denominator;
            if (t >= 0 && t <= 1 && projectsInside(path.a + direction*t, normal)) return 0;
        }
        double best = smaller(distanceSquared(path.a), distanceSquared(path.b));
        best = smaller(best, path.distanceSquared(Segment{a,b}));
        best = smaller(best, path.distanceSquared(Segment{b,c}));
        return smaller(best, path.distanceSquared(Segment{c,a}));
    }
};

enum Result { Clear, Clearance, Intersection };
constexpr double contact = 0.001; // weld endpoints round to 0.001 mm
constexpr double epsilon = 1e-8;

// Mask bit 0 permits touching the departure face, bit 1 the arrival face.
// Interior waypoints never inherit either exemption.
inline Result check(Segment path, Triangle face, double radius, int mask) {
    Point delta = path.b-path.a;
    double length = __builtin_sqrt(squared(delta));
    bool depart = (mask & 1) && face.distanceSquared(path.a) <= contact*contact;
    bool arrive = (mask & 2) && face.distanceSquared(path.b) <= contact*contact;
    if (!length && (depart || arrive)) return Clear;

    // Only shorten against the actual contact triangle. Never skip a
    // neighbouring wall, even one closer than the tool radius.
    auto inset = [&](double amount) {
        Point step = delta * (length ? smaller(amount/length, 0.49) : 0);
        return Segment{depart ? path.a+step : path.a, arrive ? path.b-step : path.b};
    };
    if (face.distanceSquared(inset(contact)) <= epsilon*epsilon) return Intersection;
    if (radius <= 0) return Clear;
    // Allow a lift/approach of at most two radii to reach full clearance.
    if (face.distanceSquared(inset(2*radius)) < radius*radius) return Clearance;
    return Clear;
}
} // namespace armvector
