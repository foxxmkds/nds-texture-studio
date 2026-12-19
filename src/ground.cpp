// Standalone ground material generator. All distances use native texture
// coordinates so that a change in resolution preserves the size of each detail.
#include <png.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
namespace fs = std::filesystem;

enum class Style { Classic, Deluxe };
enum class Surface { Dirt, Road, Transition };

struct Color {
    double r, g, b;
};

Color operator+(Color a, Color b) { return {a.r + b.r, a.g + b.g, a.b + b.b}; }
Color operator*(Color a, double v) { return {a.r * v, a.g * v, a.b * v}; }

template<class T>
T mix(T a, T b, double t) { return a * (1 - t) + b * t; }

double smooth(double t) { return t * t * (3 - 2 * t); }

double rise(double lo, double hi, double x) {
    return smooth(std::clamp((x - lo) / (hi - lo), 0., 1.));
}

// Unsigned arithmetic keeps each grid corner's noise stable across runs.
double random2(int x, int y, int seed) {
    using U = std::uint32_t;
    U a = U(x) * 0x1f1f1f1fu ^ U(y) * 0x30ef15b5u ^ U(seed) * 0x457f4a91u;
    a = (a ^ (a >> 16)) * 0x7feb352du;
    a = (a ^ (a >> 15)) * 0x846ca68bu;
    return double(a ^ (a >> 16)) / 4294967296.;
}

// Each axis spans a power of two lattice cells. Wrap before interpolation
// so the field and its slope match where neighboring tiles meet.
double field(double x, double y, int w, int h, double size, int seed) {
    const int maskX = int(w / size) - 1, maskY = int(h / size) - 1;
    x /= size;
    y /= size;
    const int i = int(std::floor(x)), j = int(std::floor(y));
    const double u = smooth(x - i), v = smooth(y - j);
    auto at = [&](int a, int b) { return random2(a & maskX, b & maskY, seed); };
    return mix(mix(at(i, j), at(i + 1, j), u),
               mix(at(i, j + 1), at(i + 1, j + 1), u), v) * 2 - 1;
}

Color lawn(double x, double y, Style style) {
    auto noise = [&](double s, int k) { return field(x, y, 32, 32, s, k); };
    const double patch = 6 * noise(4, 1) + 4 * noise(2, 2) + 2 * noise(.5, 4);
    double blades = 0;
    // Three pointed strokes per tuft, each tilted according to its root.
    const int i = int(x), j = int(y);
    for (int row = j; row <= j + 1; ++row) {
        for (int col = i - 1; col <= i + 1; ++col) {
            auto rnd = [&](int s) { return random2(col & 31, row & 31, s); };
            const double height = .27 + .43 * rnd(3);
            const double h = (row + .09 + .82 * rnd(5) - y) / height;
            if (h <= 0 || h >= 1) continue;
            const double dx = x - (col + .10 + .80 * rnd(6)) - (rnd(7) - .38) * h * .38;
            const double light = (rnd(8) - .35) * 30;
            for (int blade = -1; blade <= 1; ++blade) {
                const double t = h * (blade ? 1.32 : 1.);
                if (t >= 1) continue;
                const double offset = dx - blade * (.04 + t * .24);
                const double intensity = rise(0, .35, t) *
                                         (1 - rise(.012, .104, std::abs(offset) + .072 * t));
                blades += intensity * (light + 4 * t);
            }
        }
    }
    const double v = patch + blades + 2.7 * noise(.25, 5) + 1.4 * noise(.125, 6);
    if (style == Style::Classic) return {10 + .50 * v, 131 + v, 24 + .18 * v};

    // Alternating bands follow the mowing direction.
    const double swath = std::sin((x + y) * .39269908169872414);
    const double light = 10 * swath + 12 * noise(8, 7) + .96 * v;
    Color turf = Color{108, 186, 45} + Color{1.23, .86, .27} * light;
    // Flower clusters wrap at the edges of the lawn.
    for (int k = 0; k < 4; ++k) {
        const double u = std::remainder(x - 6 - 13 * k, 32.);
        const double d = std::remainder(y - 5 - 9 * k, 32.);
        if (u * u + d * d > 8.) continue;
        for (int p = 0; p < 3; ++p) {
            const double dx = u - (p - 1) * .86, dy = d - .39 * std::sin(k + 3.9 * p);
            const double a = std::atan2(dy, dx) + k, r = std::hypot(dx, dy);
            const double leaf = std::hypot(dx * .8, dy * 1.35);
            turf = mix(turf, Color{28, 112, 37}, .69 * (1 - rise(.27, .73, leaf + .09 * std::cos(a * 3))));
            turf = mix(turf, Color{173, 222, 39}, .72 * (1 - rise(.3, .55, leaf + .09 * std::cos(a * 3))));
            const double edge = .32 + .057 * std::cos(5 * a);
            const Color petals = (k + p) % 3 == 0 ? Color{255, 192, 53} : Color{255, 254, 232};
            turf = mix(turf, petals, 1 - rise(edge - .038, edge + .038, r));
            turf = mix(turf, Color{255, 151, 24}, 1 - rise(.091, .141, r));
        }
    }
    return turf;
}

Color sand(double x, double y, Style style) {
    auto noise = [&](double s, int k) { return field(x, y, 64, 64, s, k); };
    const double ripple = std::sin((y + 1.25 * noise(8, 21) + .52 * noise(4, 31)) * 1.570796327);
    double v = 5.5 * noise(4, 13) + 3.5 * noise(1, 14) + 2.5 * noise(.5, 15) +
               3.5 * noise(.25, 16) + 3 * noise(.125, 17) + 2.6 * ripple;
    const double grain = noise(.5, 51);
    v += 11 * rise(.65, .94, grain) - 14 * rise(.65, .94, -grain);
    const Color flecks = Color{1., 0., -.6} * (3 * noise(2, 22));
    if (style == Style::Classic)
        return Color{227, 193, 142} + Color{.86, .94, 1.15} * v + flecks;
    return Color{246, 201, 125} + Color{.74, 1., 1.4} * (v + 6 * noise(8, 15)) + flecks;
}

Color bank(double x, double y, Style style) {
    const double border = 17 + 1.8 * field(x, 0, 32, 32, 2, 47) +
                          .68 * field(x, 0, 32, 32, .5, 90) + .30 * field(x, 0, 32, 32, .125, 12);
    const double d = y - border;
    const Color tint = style == Style::Classic ? Color{28, 10, 14} : Color{-29, -39, -9};
    const Color a = lawn(x, y, style) + tint * rise(-4, .3, d);
    const Color b = sand(2 * x, y - 32, style) * (.68 + .32 * rise(-.35, 5., d));
    return mix(a, b, rise(-.35, .20, d));
}

double band(double lo, double hi, double a, double r = .06) {
    return rise(lo - r, lo + r, a) * (1. - rise(hi - r, hi + r, a));
}

Color course(double x, double y, Style style, Surface type) {
    auto noise = [&](double s, int k) { return field(x, y, 128, 16, s, k); };
    const double d = std::min(x, 128 - x);
    const double t = type == Surface::Dirt ? 1 : type == Surface::Transition ? rise(1, 32, y) : 0;
    const double grain = noise(.25, 29);
    const double flecks = 8 * rise(.63, .91, grain) - 9 * rise(.66, .93, -grain);
    const double v = 3 * noise(4, 21) + 3.7 * noise(1, 22) + 3.4 * noise(.5, 23) +
                     3.8 * noise(.25, 24) + 2.8 * noise(.125, 25) + flecks;

    if (style == Style::Classic) {
        Color road = Color{95, 89, 78} + Color{1., .96, .89} * v;
        const Color dirt = Color{170, 150, 97} + Color{1., .95, .85} *
                          (v + 2.2 * noise(2, 36) - 59 * (1 - rise(1, 13, d)));
        // Two staggered rows of checks at each edge.
        const double edge = type == Surface::Road ? 6. : 4.;
        const double xpos = edge + 4 * (int(y / 4) & 1);
        const double coverage = rise(-.05, .05, d - xpos) * (1 - rise(3.95, 4.05, d - xpos));
        const double wear = noise(.5, 46);
        const Color paint = Color{182, 180, 173} + Color{1, 1, 1} * (v * .57);
        road = mix(road, paint, coverage * (.99 - .14 * rise(.48, .91, wear)));
        const Color surface = mix(road, dirt, t);
        const double cut = (type == Surface::Road ? 4.15 : 2.6) + .76 * noise(2, 32) +
                           .35 * noise(.5, 45) + .2 * noise(.25, 48);
        Color green = Color{15, 134, 19} + Color{.47, 1., .30} * (v * .8);
        if (type == Surface::Road)
            green = mix(Color{215, 188, 128}, green, rise(.25, 2.4, d + noise(.5, 20) * .4));
        return mix(green, surface, rise(-.45, .42, d - cut));
    }

    // Fine-grained basalt with a cool shoulder and faint rubber along racing lines.
    double tracks = 0., rubber = 0.;
    for (double line : {19., 38., 59.}) {
        const double u = d - line + .15 * noise(4, 70);
        tracks += band(-2.3, 2.3, u, .95);
        rubber += band(.5, 2.2, std::abs(u), .4);
    }
    const double fine = noise(.125, 56) + noise(.25, 71);
    const double value = .85 * v + 3.2 * fine + 4.3 * field(x, y * .125, 128, 2, 1, 80);
    const double sheen = 8.5 * rise(10, 45, d) - 4 * tracks - 3.5 * rubber;
    Color road = Color{79, 79, 86} + Color{.96, 1., 1.05} * (value + sheen);
    road = road + Color{3.4, 3.2, 3.2} * std::sin(y * .39269908169872414);
    const double dry = field(x, y * .25, 128, 4, 1, 60);
    const Color dirt = Color{226, 186, 111} + Color{.88, 1., 1.05} *
                       (value + 7 * dry - 40 * (1 - rise(1, 12, d)) - 6 * tracks + 7 * rise(18, 55, d));

    // Paint a fluted red and white kerb, then inset two rows of checks.
    const double y8 = std::remainder(y, 8.);
    const double kerb = band(2.4, 8.0, d);
    const double rim = rise(2.3, 2.9, d) * (1 - rise(7.7, 8.05, d));
    const double joint = 1 - rise(.002, .092, std::abs(y8));
    Color paint = mix(Color{227, 43, 38}, Color{253, 246, 225},
                      rise(-.08, .08, std::sin(y * .39269908169872414)));
    paint = paint * (.74 + .26 * rim - .16 * joint + .038 * std::cos(y * 3.14159265359));
    paint = paint + Color{1., .94, .76} * (v * .57 + 23 * band(3.0, 3.3, d) + 17 * band(7.3, 7.61, d));
    road = mix(road, Color{53, 51, 59} + Color{1., 1., 1.} * v, band(1.7, 8.45, d));
    road = mix(road, paint, kerb);
    double checks = 0.;
    for (int k = 0; k < 2; ++k) {
        const double a = 8.72 + 2 * k;
        const double yy = std::remainder(y - 1 - 2 * k, 4.);
        checks += band(a, a + 2, d) * band(-1, 1, yy);
    }
    road = mix(road, Color{218, 220, 210} + Color{.64, .66, .68} * v,
               checks * (.89 - .16 * rise(.45, .97, fine)));
    const Color surface = mix(road, dirt, t);
    const double cut = mix(1.25, 2.9, t) + (.3 + .54 * t) * noise(2, 32) +
                       .28 * noise(.5, 45) + .11 * noise(.25, 48);
    const Color green = Color{96, 173, 39} + Color{1., .79, .25} * (v + 7 * noise(2, 15));
    return mix(green, surface, rise(-.22, .25, d - cut));
}

struct Tile {
    const char* name;
    int width, height;
    Color (*sample)(double, double, Style);
    bool wrapX, wrapY;
};

template<Surface S>
Color strip(double x, double y, Style style) { return course(x, y, style, S); }

constexpr Tile tiles[] = {
    {"lawn.png", 32, 32, lawn, true, true},
    {"sand.png", 64, 64, sand, true, true},
    {"bank.png", 32, 32, bank, true, false},
    {"dirt.png", 128, 16, strip<Surface::Dirt>, false, true},
    {"road.png", 128, 16, strip<Surface::Road>, false, true},
    {"transition.png", 128, 32, strip<Surface::Transition>, false, false},
};

struct Options {
    fs::path out;
    Style style = Style::Deluxe;
    int scale = 16;
    bool force = false;
};

void render(const Tile& tile, const Options& options) {
    const int w = tile.width * options.scale, h = tile.height * options.scale;
    std::vector<unsigned char> pixels(4 * w * h);
    auto sample = [&](double x, double y) { return tile.sample(x, y, options.style); };
    auto check = [&](Color a, Color b) {
        if (std::max({std::abs(a.r - b.r), std::abs(a.g - b.g), std::abs(a.b - b.b)}) > 1e-5)
            throw std::runtime_error(std::string("Periodic boundary failed for ") + tile.name);
    };
    for (int j = 0; j < h; ++j) {
        for (int i = 0; i < w; ++i) {
            const double x = (i + .5) / options.scale, y = (j + .5) / options.scale;
            if (tile.wrapX && i == 0) check(sample(0, y), sample(tile.width, y));
            if (tile.wrapY && j == 0) check(sample(x, 0), sample(x, tile.height));
            const Color c = sample(x, y);
            int p = 4 * (j * w + i);
            for (double channel : {c.r, c.g, c.b})
                pixels[p++] = static_cast<unsigned char>(std::clamp(std::lround(channel), 0L, 255L));
            pixels[p] = 255;
        }
    }

    const fs::path path = options.out / tile.name;
#ifdef _WIN32
    std::FILE* file = _wfopen(path.c_str(), options.force ? L"wb" : L"wbx");
#else
    std::FILE* file = std::fopen(path.c_str(), options.force ? "wb" : "wbx");
#endif
    if (!file) throw std::runtime_error("Cannot open " + path.string() + " for writing");
    png_image image{};
    image.version = PNG_IMAGE_VERSION;
    image.width = w;
    image.height = h;
    image.format = PNG_FORMAT_RGBA;
    const bool success = png_image_write_to_stdio(&image, file, 0, pixels.data(), 0, nullptr);
    const int closeResult = std::fclose(file);
    png_image_free(&image);
    if (!success || closeResult != 0)
        throw std::runtime_error("Failed to write " + path.string() + " " + image.message);
    std::cout << w << "x" << h << " " << path.string() << '\n';
}

Options parse(int argc, char** argv) {
    Options options;
    bool haveStyle = false, haveScale = false;
    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        auto value = [&]() -> std::string {
            if (i + 1 == argc || !*argv[i + 1] || std::string(argv[i + 1]).rfind("--", 0) == 0)
                throw std::invalid_argument("Missing value for " + arg);
            return argv[++i];
        };
        if (arg == "--out" && options.out.empty()) {
            options.out = value();
        } else if (arg == "--style" && !haveStyle) {
            const auto v = value();
            if (v == "classic") options.style = Style::Classic;
            else if (v != "deluxe") throw std::invalid_argument("Expected --style classic or deluxe");
            haveStyle = true;
        } else if (arg == "--scale" && !haveScale) {
            const auto v = value();
            if (v != "4" && v != "8" && v != "16" && v != "32")
                throw std::invalid_argument("Expected --scale 4, 8, 16 or 32");
            options.scale = std::stoi(v);
            haveScale = true;
        } else if (arg == "--force" && !options.force) {
            options.force = true;
        } else {
            throw std::invalid_argument("Unknown or repeated argument " + arg);
        }
    }
    if (options.out.empty()) throw std::invalid_argument("Missing --out DIR");
    return options;
}

constexpr char usage[] =
    "Usage: nds-ground --out DIR [--style deluxe|classic] [--scale 4|8|16|32] [--force]\n"
    "Create six procedural RGBA PNGs. Defaults are deluxe and 16x.\n"
    "Use --force to replace existing tiles in DIR.\n";
} // namespace

int main(int argc, char** argv) {
    if (argc == 2 && std::string(argv[1]) == "--help") {
        std::cout << usage;
        return 0;
    }
    try {
        const auto options = parse(argc, argv);
        fs::create_directories(options.out);
        // Check the whole batch before writing the first tile.
        for (const auto& tile : tiles) {
            const fs::path path = options.out / tile.name;
            const auto status = fs::symlink_status(path);
            if (!fs::exists(status)) continue;
            if (!fs::is_regular_file(status))
                throw std::runtime_error("Expected a regular file at " + path.string());
            if (!options.force)
                throw std::runtime_error("File already exists at " + path.string() + " (use --force)");
        }
        for (const auto& tile : tiles) render(tile, options);
        return 0;
    } catch (const std::invalid_argument& e) {
        std::cerr << "nds-ground: " << e.what() << '\n' << usage;
        return 2;
    } catch (const std::exception& e) {
        std::cerr << "nds-ground: " << e.what() << '\n';
        return 1;
    }
}
