// Build a directory of replacement PNGs without using an emulator or ROM.
#include <png.h>

#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace {
namespace fs = std::filesystem;
using Error = std::runtime_error;
using Plan = std::map<std::string, fs::path>;
constexpr std::uint64_t MiB = 1024 * 1024;

constexpr char usage[] =
    "nds-pack build OUTPUT_DIR TILES_DIR MAP [MAP ...]\n"
    "nds-pack check PACK_DIR\n"
    "nds-pack catalog DUMP_DIR\n"
    "Each line of a map contains a tile filename and a native texture key.\n"
    "Use catalog on a private native dump to list available keys.\n";

struct Size {
    unsigned width, height;
};

// The digest identifies the original, palette-expanded RGBA bytes.
// Hashing a replacement or a compressed PNG would produce the wrong key.
Size nativeSize(const std::string& key) {
    static const std::regex pattern(
        R"((8|16|32|64|128|256|512|1024)x(8|16|32|64|128|256|512|1024)-[0-9a-f]{64}\.png)");
    std::smatch m;
    if (!std::regex_match(key, m, pattern)) throw Error("Invalid texture key " + key);
    return {unsigned(std::stoul(m[1].str())), unsigned(std::stoul(m[2].str()))};
}

struct Image {
    png_image value{};
    Image() { value.version = PNG_IMAGE_VERSION; }
    ~Image() { png_image_free(&value); }
    Image(const Image&) = delete;
    Image& operator=(const Image&) = delete;
};

// libpng can finish reading pixels without an IEND. WiDeScreen 1.1.1 requires
// the complete chunk and only implements tRNS transparency for palette PNGs.
void checkChunks(const std::vector<png_byte>& png, const fs::path& file, bool indexed) {
    for (std::size_t offset = 8; offset + 12 <= png.size();) {
        const auto length = png_get_uint_32(png.data() + offset);
        if (length > png.size() - offset - 12) break;
        const std::string_view type(reinterpret_cast<const char*>(png.data() + offset + 4), 4);
        if (type == "IEND") {
            if (length == 0) return;
            break;
        }
        if (type == "tRNS" && !indexed)
            throw Error("Unsupported color-key transparency in " + file.string() +
                        ". Export as RGBA with an alpha channel.");
        offset += 12 + length;
    }
    throw Error("Missing or incomplete PNG end chunk in " + file.string());
}

struct Sheet {
    unsigned scale;
    std::uint64_t decodedBytes;
};

Sheet inspect(const fs::path& file, const std::string& key, bool native) {
    const auto src = nativeSize(key);
    if (!fs::is_regular_file(fs::symlink_status(file)))
        throw Error("Expected a regular PNG file at " + file.string());

    const auto bytes = fs::file_size(file);
    if (bytes > 64 * MiB) throw Error("PNG exceeds the 64 MiB limit at " + file.string());
    std::vector<png_byte> data(bytes);
    std::ifstream input(file, std::ios::binary);
    if (!input.read(reinterpret_cast<char*>(data.data()), bytes))
        throw Error("Cannot read " + file.string());

    Image png;
    auto& image = png.value;
    if (!png_image_begin_read_from_memory(&image, data.data(), data.size()))
        throw Error("Cannot open " + file.string() + " (" + image.message + ")");
    checkChunks(data, file, image.format & PNG_FORMAT_FLAG_COLORMAP);
    const unsigned k = image.width / src.width;
    const bool allowed = native ? k == 1 : (k == 2 || k == 4 || k == 8 || k == 16 || k == 32);
    if (!allowed || image.width > 4096 || image.height > 4096 ||
        image.width != k * src.width || image.height != k * src.height)
        throw Error("Incompatible dimensions for " + file.string() + " and " + key);

    // Check the pixel stream too. A readable IHDR alone is insufficient.
    image.format = PNG_FORMAT_RGBA;
    std::vector<png_byte> pixels(PNG_IMAGE_SIZE(image));
    if (!png_image_finish_read(&image, nullptr, pixels.data(), 0, nullptr))
        throw Error("Cannot decode " + file.string() + " (" + image.message + ")");
    return {k, pixels.size()};
}

void warnBudget(std::uint64_t bytes) {
    if (bytes > 256 * MiB)
        std::cerr << "Warning: these sheets exceed the 256 MiB budget if all are resident "
                     "at once. The renderer may fall back to original textures.\n";
}

void readMap(Plan& plan, const fs::path& tiles, const fs::path& path) {
    std::ifstream input(path);
    if (!input) throw Error("Cannot read " + path.string());
    static const std::regex tileName(R"([a-zA-Z0-9][a-zA-Z0-9_.-]*\.png)");
    std::string line;
    unsigned number = 0;
    bool any = false;
    while (std::getline(input, line)) {
        ++number;
        std::istringstream row(line.substr(0, line.find('#')));
        std::string name, key, extra;
        if (!(row >> name)) continue;
        const std::string where = path.string() + " line " + std::to_string(number);
        if (!std::regex_match(name, tileName) || !(row >> key) || (row >> extra))
            throw Error("Expected a simple tile filename and one key at " + where);
        nativeSize(key);
        if (!plan.emplace(key, tiles / name).second)
            throw Error("Duplicate texture key at " + where);
        any = true;
    }
    if (input.bad() || !any) throw Error("Unreadable or empty map " + path.string());
}

void build(int argc, char** argv) {
    const fs::path out = argv[2];
    if (fs::exists(fs::symlink_status(out)))
        throw Error("Choose a new output directory. Already exists at " + out.string());
    Plan plan;
    for (int i = 4; i < argc; ++i) readMap(plan, argv[3], argv[i]);
    std::uint64_t total = 0;
    for (const auto& [key, file] : plan) {
        const auto [scale, bytes] = inspect(file, key, false);
        total += bytes;
        std::cout << file.filename().string() << "  " << scale << "x  " << key << '\n';
    }
    warnBudget(total);
    // Only mapped files may enter a pack, even if tiles contains other files.
    if (!fs::create_directories(out)) throw Error("Cannot create " + out.string());
    try {
        for (const auto& [key, file] : plan) fs::copy_file(file, out / key);
    } catch (const fs::filesystem_error& e) {
        throw Error(std::string("Incomplete output. ") + e.what());
    }
    std::cout << "Built " << plan.size() << " replacements in " << out.string() << '\n';
}

void check(const fs::path& folder, bool native) {
    std::vector<fs::path> paths;
    for (const auto& item : fs::directory_iterator(folder)) {
        if (item.path().filename() == ".DS_Store") continue;
        paths.push_back(item.path());
    }
    if (paths.empty()) throw Error("No textures in " + folder.string());
    std::sort(paths.begin(), paths.end());
    std::uint64_t total = 0;
    for (const auto& path : paths) {
        const auto key = path.filename().string();
        const auto [scale, bytes] = inspect(path, key, native);
        total += bytes;
        if (native) std::cout << key << '\n';
        else std::cout << scale << "x  " << key << '\n';
    }
    if (!native) {
        warnBudget(total);
        std::cout << "Checked " << paths.size() << " replacements\n";
    }
}
} // namespace

int main(int argc, char** argv) {
    try {
        const std::string cmd = argc > 1 ? argv[1] : "";
        if (cmd == "--help" && argc == 2) std::cout << usage;
        else if (cmd == "build" && argc >= 5) build(argc, argv);
        else if ((cmd == "check" || cmd == "catalog") && argc == 3)
            check(argv[2], cmd == "catalog");
        else {
            std::cerr << usage;
            return 2;
        }
    } catch (const std::exception& e) {
        std::cerr << "nds-pack: " << e.what() << '\n';
        return 1;
    }
}
