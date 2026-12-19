// Procedural scenery for macOS. Coordinates in the drawing routines are
// measured in native texels, except for the two direct RGBA pixel loops.
#include <CoreGraphics/CoreGraphics.h>
#include <png.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <initializer_list>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
namespace fs = std::filesystem;
using RGB = std::uint32_t;
using Points = std::initializer_list<CGPoint>;
using Stops = std::initializer_list<RGB>;
using Bytes = std::vector<std::uint8_t>;

constexpr int scale = 16;

RGB mix(RGB a, RGB b, double weight) {
    RGB result = 0;
    weight = std::clamp(weight, 0., 1.);
    for (int shift : {0, 8, 16}) {
        const double left = (a >> shift) & 255;
        const double right = (b >> shift) & 255;
        result |= RGB(left * (1 - weight) + right * weight + .5) << shift;
    }
    return result;
}

void putPixel(std::uint8_t *pixel, RGB color) {
    pixel[0] = color >> 16;
    pixel[1] = color >> 8;
    pixel[2] = color;
    pixel[3] = 255;
}

class Canvas {
    Bytes pixels;
    CGColorSpaceRef space;
    CGContextRef g;
    std::mt19937 random{75864};

    double rnd() { return double(random()) / 4294967296.; }

    void color(RGB c, double alpha) {
        const double r = (c >> 16) / 255.;
        const double green = ((c >> 8) & 255) / 255.;
        const double b = (c & 255) / 255.;
        CGContextSetRGBFillColor(g, r, green, b, alpha);
        CGContextSetRGBStrokeColor(g, r, green, b, alpha);
    }

    void save() { CGContextSaveGState(g); }
    void restore() { CGContextRestoreGState(g); }
    void move(double x, double y) { CGContextTranslateCTM(g, x, y); }

    void oval(double x, double y, double w, double h, RGB c, double alpha = 1) {
        color(c, alpha);
        CGContextFillEllipseInRect(g, CGRectMake(x, y, w, h));
    }

    void path(Points pts) {
        CGContextBeginPath(g);
        CGContextAddLines(g, pts.begin(), pts.size());
    }

    void polygon(Points pts, RGB c, double alpha = 1) {
        color(c, alpha);
        path(pts);
        CGContextClosePath(g);
        CGContextFillPath(g);
    }

    void line(Points pts, double width, RGB c, double alpha = 1) {
        color(c, alpha);
        CGContextSetLineWidth(g, width);
        path(pts);
        CGContextStrokePath(g);
    }

    void roundedPath(double x, double y, double w, double h, double radius) {
        auto p = CGPathCreateWithRoundedRect(CGRectMake(x, y, w, h), radius, radius, nullptr);
        CGContextAddPath(g, p);
        CGPathRelease(p);
    }

    void box(double x, double y, double w, double h, double radius, RGB c) {
        roundedPath(x, y, w, h, radius);
        color(c, 1);
        CGContextFillPath(g);
    }

    void gradient(CGPoint start, CGPoint end, Stops stops) {
        std::vector<CGFloat> values;
        for (auto c : stops) {
            values.insert(values.end(), {(c >> 16) / 255., ((c >> 8) & 255) / 255.,
                                         (c & 255) / 255., 1.});
        }
        auto ramp = CGGradientCreateWithColorComponents(space, values.data(), nullptr, stops.size());
        CGContextDrawLinearGradient(g, ramp, start, end,
            kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
        CGGradientRelease(ramp);
    }

    void block(RGB base) {
        save();
        color(mix(base, 0x150f2c, .52), 1);
        CGContextFillRect(g, CGRectMake(0, 0, 8, 4));
        box(.045, .04, 7.88, 3.8, .29, mix(base, 0x554765, .64));
        box(.045, .04, 7.74, 3.66, .25, mix(base, 0xfffcf4, .76));
        box(.17, .18, 7.50, 3.41, .2, mix(base, 0xc7b194, .3));
        roundedPath(.21, .29, 7.25, 3.11, .19);
        CGContextClip(g);
        gradient({.36, .21}, {1.31, 3.58},
                 {mix(base, 0xfff5df, .36), base, mix(base, 0x795b63, .12)});
        for (int k = 0; k < 110; ++k) {
            const double x = .3 + 7.13 * rnd(), y = .2 + 3.16 * rnd();
            const double w = .05 + .31 * rnd(), h = .03 + .13 * rnd();
            oval(x, y, w, h, k % 2 ? 0xfef1de : 0x665654, .095);
        }
        restore();
    }

    void branch(double x, double y, double dx, double dy, double width,
                RGB light, RGB mid, RGB dark) {
        save();
        move(x, y);
        CGContextRotateCTM(g, -std::atan2(dx, dy));
        const double len = std::hypot(dx, dy);
        auto p = CGPathCreateMutable();
        CGPathMoveToPoint(p, nullptr, 0, -width * .4);
        CGPathAddCurveToPoint(p, nullptr, -width * .92, len * .18, -width * .91,
                              len * .68, -width * .16, len * .98);
        CGPathAddQuadCurveToPoint(p, nullptr, 0, len * 1.07, width * .16, len * .98);
        CGPathAddCurveToPoint(p, nullptr, width * .91, len * .68, width * .92,
                              len * .18, 0, -width * .4);
        CGPathCloseSubpath(p);

        // A displaced stroke creates the shadow. Clip the branch before
        // applying the gradient and fine strokes along the needles.
        save();
        move(0, .35);
        color(dark, .56);
        CGContextSetLineWidth(g, .72);
        CGContextAddPath(g, p);
        CGContextStrokePath(g);
        restore();
        const auto bounds = CGPathGetPathBoundingBox(p);
        CGContextAddPath(g, p);
        CGContextClip(g);
        CGPathRelease(p);
        gradient(bounds.origin, {bounds.origin.x, bounds.origin.y + bounds.size.height},
                 {dark, mid, light, mix(mid, light, .4)});
        polygon({{-.16 * width, -width}, {-width * .13, len * .5}, {-width * .17, len},
                 {-width * .78, len}, {-width * .78, -width}}, 0x9efd92, .088);
        for (int k = 0; k < 4; ++k) {
            const double t = (k + 3) * .125;
            const RGB tint = k % 2 ? 0xa9fc87 : 0x034e4b;
            line({{-.04 * width, t * len}, {-.48 * width, (t + .22) * len}}, .25, tint, .24);
            line({{.06 * width, t * len}, {.5 * width, (t + .21) * len}}, .31, tint, .19);
        }
        restore();
    }

    static double edge(double x) {
        const double t = x * M_PI / 16;
        return 6.14 - .91 * sin(2 * t) - .18 * cos(4 * t) + .09 * sin(8 * t) + .06 * sin(21 * t);
    }

public:
    Canvas(int w, int h) : pixels(std::size_t(w) * h * 4), space(CGColorSpaceCreateDeviceRGB()) {
        if (!space) throw std::runtime_error("Cannot create RGB color space");
        g = CGBitmapContextCreate(pixels.data(), w, h, 8, w * 4, space,
                                  kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
        if (!g) {
            CGColorSpaceRelease(space);
            throw std::runtime_error("Cannot create bitmap context");
        }
        CGContextTranslateCTM(g, 0, h);
        CGContextScaleCTM(g, scale, -scale);
        CGContextSetLineJoin(g, kCGLineJoinRound);
        CGContextSetLineCap(g, kCGLineCapRound);
    }

    Canvas(const Canvas &) = delete;
    Canvas &operator=(const Canvas &) = delete;

    ~Canvas() {
        CGContextRelease(g);
        CGColorSpaceRelease(space);
    }

    const Bytes &cutout() {
        CGContextFlush(g);
        // Keep the original binary alpha test on the fir and grass silhouettes.
        for (std::size_t i = 0; i < pixels.size(); i += 4) {
            const int a = pixels[i + 3];
            if (a < 128) {
                std::fill_n(&pixels[i], 4, 0);
            } else if (a != 255) {
                for (int j = 0; j < 3; ++j) pixels[i + j] = std::min(255, 255 * pixels[i + j] / a);
                pixels[i + 3] = 255;
            }
        }
        return pixels;
    }

    // The original batch consumed 19,140 random draws before water and
    // another 72 for its Voronoi sites. Independent streams reproduce those
    // patterns even when a caller changes the order of the materials.
    void water() {
        random.discard(19140);
        double px[6][6], py[6][6];
        for (int i = 0; i < 6; ++i) {
            for (int j = 0; j < 6; ++j) {
                px[i][j] = .14 + .72 * rnd();
                py[i][j] = .14 + .72 * rnd();
            }
        }

        // Warp a periodic Voronoi grid. Its two nearest points approach
        // equal distance at a cell edge, which receives the brightest tint.
        constexpr int n = 64 * scale;
        for (int y = 0; y < n; ++y) {
            for (int x = 0; x < n; ++x) {
                const double u = x * 2 * M_PI / n, v = y * 2 * M_PI / n;
                const double a = x * 6. / n + .095 * sin(4 * v + u) + .05 * cos(6 * u - 3 * v);
                const double b = y * 6. / n + .09 * cos(3 * u - 2 * v) + .07 * sin(5 * v + 3 * u);
                double lo = 10, hi = 11;
                for (int i = int(floor(a)) - 1; i <= int(floor(a)) + 1; ++i) {
                    for (int j = int(floor(b)) - 1; j <= int(floor(b)) + 1; ++j) {
                        const int ii = (i + 6) % 6, jj = (j + 6) % 6;
                        const double dx = a - i - px[ii][jj], dy = b - j - py[ii][jj];
                        const double d = dx * dx + dy * dy;
                        if (d < lo) {
                            hi = lo;
                            lo = d;
                        } else if (d < hi) {
                            hi = d;
                        }
                    }
                }
                const double border = sqrt(hi) - sqrt(lo);
                const double light = .45 + .26 * sin(4 * u - 3 * v) + .21 * cos(2 * u + 5 * v);
                const double wave = sin(v * 11 + u * 5 + .68 * cos(4 * u - 7 * v) + .34 * sin(u * 8 + 9 * v));
                const double silk = .45 + .18 * sin(2 * u + 3 * v) + .32 * cos(3 * u - v) + .056 * wave;
                const double shine = .49 + .23 * cos(6 * u - 13 * v) + .25 * sin(2 * u - 7 * v);
                RGB c = mix(0x0860c5, 0x24e0de, silk);
                c = mix(c, 0x66f5f6, (.09 + .41 * light) * exp(-border * border * 36));
                c = mix(c, 0xf3ffff, .84 * light * exp(-border * border * 600));
                c = mix(c, 0xc6faff, .41 * shine * exp(-20 * (1 - wave)));
                c = mix(c, 0xffffff, .79 * pow(shine, 4.) * exp(-78 * (1 - wave)));
                putPixel(pixels.data() + 4 * (y * n + x), c);
            }
        }
    }

    void stone() {
        random.discard(19140 + 72);
        for (int row = 0; row < 4; ++row) {
            for (int col = 0; col < 2; ++col) {
                save();
                move(col * 16 - (row % 2 ? 8 : 0), row * 8);
                CGContextScaleCTM(g, 2, 2);
                const auto base = mix(0x637b98, 0xb2c2d0, .27 + .58 * rnd());
                const auto state = random;
                block(base);
                if (col == 0 && row % 2) {
                    // Repeat the same speckles across the horizontal seam.
                    random = state;
                    move(16, 0);
                    block(base);
                }
                restore();
            }
        }
    }

    void shingles() {
        // Overlap rows in reverse order to give each tile a glazed lip.
        for (int i = 2; i >= 0; --i) {
            for (int j = 0; j < (i == 1 ? 2 : 1); ++j) {
                save();
                move(i == 1 ? 16 * j - 8 : 0, i * 8. - 8);
                box(0, -7, 16, 23, 7.99, 0x74051d);
                box(.12, -6.8, 15.76, 22, 7.85, 0xb10924);
                roundedPath(.29, -6.7, 15.42, 21.56, 7.68);
                CGContextClip(g);
                gradient({5, 5}, {8, 14}, {0x990626, 0xd81227, 0xfb292e, 0xff5240});
                oval(2.4, 9.3, 1.7, 2.5, 0xffd0a6, .29);
                oval(3., 10., .68, .95, 0xfff7ce, .45);
                line({{4, 13.3}, {6.7, 14.4}, {9.3, 14.4}, {11, 13.7}}, .38, 0xffab77, .8);
                restore();
            }
        }
    }

    void fir() {
        save();
        CGContextClipToRect(g, CGRectMake(29, 60, 10, 68));
        gradient({29, 60}, {39, 60}, {0x713720, 0x965228, 0xd18c45, 0xb8652f, 0x773622, 0x562621});
        restore();
        save();
        CGContextClipToRect(g, CGRectMake(29, 91, 10, 37));
        for (double y = 96; y < 136; y += 7.7) {
            line({{29, y + 2.7}, {31, y + 1.3}, {35, y - .42}, {39, y - 1.6}}, 1.1, 0x512117, .63);
            line({{29, y + 3.1}, {31, y + 1.7}, {35, y - .02}, {39, y - 1.2}}, .42, 0xffcb74, .68);
        }
        for (int j = 0; j < 20; ++j) {
            const double x = 29 + 10 * rnd(), y = 96 + 32 * rnd();
            line({{x, y}, {x + .12, y + 6}}, .12, 0x612820, .3);
        }
        restore();
        for (int k = 0; k < 64; ++k) {
            const double x = 23 + 20 * rnd();
            const double tipX = x + .7 - 1.6 * rnd(), tipY = 127 - rnd() * 2.9;
            polygon({{x, 128}, {tipX, tipY}, {x + .95, 128}}, mix(0x389620, 0x73dd35, rnd()));
        }
        // Sweep each row from back to front and taper towards the crown.
        constexpr double radii[] = {30.4, 29., 26.5, 23., 18., 11.25};
        for (int i = 0; i < 6; ++i) {
            const double x = 32.4 + .62 * sin(i * 1.2), y = 76. - 12.95 * i, r = radii[i];
            const double u = i / 5.;
            const RGB deep = mix(0x033139, 0x065745, u), middle = mix(0x05684e, 0x1b9b66, u);
            const RGB high = mix(0x28b271, 0xa0e74a, u);
            oval(x - r * .87, y - 1, r * 1.74, 18, deep);
            for (int layer = 0; layer < 3; ++layer) {
                const double fraction = 1. - .18 * layer;
                const int n = 6 - i / 2;
                for (int j = 2 * n; j >= 0; --j) {
                    const int k = j % 2 ? (-j - 1) / 2 : j / 2;
                    const double t = (k + (rnd() - .5) * .24) / n;
                    const double width = r * (1.46 + .35 * rnd()) / (n + .86);
                    const double l = .32 + .3 * rnd() - .25 * t + .15 * layer;
                    const double h = 19.8 - 7.9 * pow(fabs(t), 1.6) - 4.5 * layer + 1.8 * rnd();
                    const double off = t * fraction * r;
                    branch(x + off * .4, y - 8. - .36 * layer, off * .57, h + 8., width,
                           mix(middle, high, l), mix(deep, middle, l + .13), deep);
                }
            }
        }
        branch(32.4, 6, -.5, 14.4, 5.6, 0xc0e96b, 0x55b85a, 0x137854);
    }

    void grassEdge() {
        // The transparency boundary follows a sum of periodic waves.
        constexpr int w = 32 * scale, h = 8 * scale;
        for (int j = 0; j < h; ++j) {
            for (int i = 0; i < w; ++i) {
                const double x = (i + .5) / scale, y = (j + .5) / scale, d = edge(x) - y;
                if (d < 0) continue;
                const double t = x * M_PI / 16;
                RGB c = mix(0x70b927, 0x9bd338, std::min(1., y * .4) *
                            (.16 + .13 * sin(3 * t + y) + .10 * sin(7 * t + 2 * y)));
                c = mix(c, 0x366f23, .85 * exp(-d * .79));
                putPixel(pixels.data() + 4 * (w * j + i), c);
            }
        }
        random.discard(640); // Offset of the original bank fringe in the stream.
        for (int i = 0; i < 220; ++i) {
            const double u = 32 * rnd(), v = .17 + (edge(u) - 1.21) * rnd(), height = .12 + rnd() * .68;
            for (double x : {u, u + 32, u - 32}) {
                polygon({{x - .10, v + height * .1}, {x, v + height}, {x + .20, v}},
                        i % 2 ? 0xa9d951 : 0x4a9429, .26);
            }
        }
    }
};

struct Texture {
    const char *filename;
    int width;
    int height;
    void (Canvas::*draw)();
};

constexpr Texture textures[] = {
    {"water.png", 64, 64, &Canvas::water},
    {"stone.png", 32, 32, &Canvas::stone},
    {"shingles.png", 16, 16, &Canvas::shingles},
    {"fir.png", 64, 128, &Canvas::fir},
    {"grass-edge.png", 32, 8, &Canvas::grassEdge},
};

void render(const Texture &tile, const fs::path &file, bool force) {
    const int w = tile.width * scale, h = tile.height * scale;
    Canvas canvas(w, h);
    (canvas.*tile.draw)();
    const auto &pixels = canvas.cutout();

    png_image out{};
    out.version = PNG_IMAGE_VERSION;
    out.width = w;
    out.height = h;
    out.format = PNG_FORMAT_RGBA;
    std::FILE *stream = std::fopen(file.c_str(), force ? "wb" : "wbx");
    if (!stream) throw std::runtime_error("Cannot create " + file.string());
    const bool success = png_image_write_to_stdio(&out, stream, 0, pixels.data(), 0, nullptr);
    const int closed = std::fclose(stream);
    png_image_free(&out);
    if (!success || closed != 0) throw std::runtime_error("Cannot write " + file.string());
    std::cout << w << "x" << h << " " << file.string() << '\n';
}

constexpr auto usage = "Usage: nds-scenery --out DIR [--force]\n";
} // namespace

int main(int argc, char **argv) {
    if (argc == 2 && std::string(argv[1]) == "--help") {
        std::cout << usage
                  << "Generate 16x water, stone, shingles, fir and grass-edge PNGs.\n"
                  << "Use --force to replace existing regular files.\n";
        return 0;
    }
    fs::path directory;
    bool force = false;
    try {
        for (int i = 1; i < argc; ++i) {
            const std::string arg = argv[i];
            if (arg == "--out" && directory.empty() && i + 1 < argc && *argv[i + 1] &&
                std::string(argv[i + 1]).rfind("--", 0) != 0) {
                directory = argv[++i];
            } else if (arg == "--force" && !force) {
                force = true;
            } else {
                throw std::invalid_argument("Invalid or incomplete argument " + arg);
            }
        }
        if (directory.empty()) throw std::invalid_argument("Choose an output directory");
        fs::create_directories(directory);
        for (const auto &tile : textures) {
            const auto file = directory / tile.filename;
            const auto status = fs::symlink_status(file);
            if (!fs::exists(status)) continue;
            if (!fs::is_regular_file(status))
                throw std::runtime_error("Expected a regular file at " + file.string());
            if (!force)
                throw std::runtime_error("File already exists at " + file.string() + " (use --force)");
        }
        for (const auto &tile : textures) render(tile, directory / tile.filename, force);
        return 0;
    } catch (const std::invalid_argument &error) {
        std::cerr << "nds-scenery: " << error.what() << '\n' << usage;
        return 2;
    } catch (const std::exception &error) {
        std::cerr << "nds-scenery: " << error.what() << '\n';
        return 1;
    }
}
