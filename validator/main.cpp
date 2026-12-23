// Moogy-V8 preset validator. Compiled against the plug-in's own core sources, read in place
// from ../../Moogy-V8-1.3/core (never copied, never changed), so a .m1p file is checked by
// the very parser and importer the plug-in runs.
//
//   moogy_preset_validator --list files.txt [--values N]
//       files.txt: one UTF-8 path per line. For each .m1p file: synth::m1p::parse, then
//       synth::m1p::convert for synth 1, 2 and 3. With --values N, also prints every
//       parameter value and route that synth N converts to (for comparing the tool's port).
//       For each .polypreset file: every <P> checked with the plug-in's parameter table
//       (indexOf, isInPreset, the stored choice names, params::limit) and every <Route>
//       with the plug-in's source and destination names. That part reads the format this
//       tool writes; it is not JUCE's XML parser (presets::read needs JUCE).
//   Output: one JSON object per file and line, on stdout. Exit code 0 when every file passes.
#include "synth/M1pImport.h"
#include "synth/Parameters.h"
#include "synth/Session.h"

#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <locale>
#include <sstream>
#include <string>
#include <vector>

namespace
{
std::string json (const std::string& s)
{
    std::string out = "\"";
    for (const unsigned char c : s)
    {
        if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char> (c); }
        else if (c < 0x20) { char b[8]; std::snprintf (b, sizeof (b), "\\u%04x", c); out += b; }
        else out += static_cast<char> (c);
    }
    return out + "\"";
}

std::string number (double v)
{
    std::ostringstream out;
    out.imbue (std::locale::classic());
    out.precision (9);
    out << v;
    return out.str();
}

bool readBytes (const std::string& utf8Path, std::string& bytes)
{
    std::ifstream in (std::filesystem::u8path (utf8Path), std::ios::binary);
    if (! in)
        return false;
    std::ostringstream all;
    all << in.rdbuf();
    bytes = all.str();
    return true;
}

bool endsWith (const std::string& s, const std::string& end)
{
    if (s.size() < end.size()) return false;
    for (std::size_t i = 0; i < end.size(); ++i)
        if (std::tolower (static_cast<unsigned char> (s[s.size() - end.size() + i])) != end[i])
            return false;
    return true;
}

// ---------------------------------------------------------------- .m1p
bool checkM1p (const std::string& path, const std::string& bytes, int valuesFor)
{
    using namespace synth;
    m1p::File file;
    const std::string refused = m1p::parse (bytes.data(), bytes.size(), file);
    std::cout << "{\"file\":" << json (path) << ",\"kind\":\"m1p\",\"parse\":" << json (refused);
    if (! refused.empty())
    {
        std::cout << "}\n";
        return false;
    }
    std::cout << ",\"lines\":" << file.lines << ",\"skipped\":" << file.skipped << ",\"raw\":" << file.raw
              << ",\"repeated\":" << file.repeated << ",\"synths\":[";
    for (int n = 1; n <= 3; ++n)
    {
        m1p::Result result;
        const std::string nothing = m1p::convert (file, n, result);
        std::cout << (n > 1 ? "," : "") << "{\"synth\":" << n << ",\"convert\":" << json (nothing);
        if (nothing.empty())
        {
            std::cout << ",\"imported\":" << result.count (m1p::Note::imported)
                      << ",\"guessed\":" << result.count (m1p::Note::guessed)
                      << ",\"limited\":" << result.count (m1p::Note::limited)
                      << ",\"notImported\":" << result.count (m1p::Note::notImported);
            if (n == valuesFor)
            {
                const auto& table = params::table();
                std::cout << ",\"values\":{";
                for (std::size_t i = 0; i < table.size(); ++i)
                    std::cout << (i ? "," : "") << json (table[i].id) << ":" << number (result.values[i]);
                std::cout << "},\"routes\":[";
                bool first = true;
                for (int s = 0; s < numRoutes; ++s)
                {
                    const auto& r = result.routes[0][static_cast<std::size_t> (s)];
                    if (! r.isUsed())
                        continue;
                    std::cout << (first ? "" : ",") << "[" << s + 1 << "," << json (modSourceNames[static_cast<int> (r.source)])
                              << "," << json (modDestNames[static_cast<int> (r.dest)]) << ","
                              << json (modSourceNames[static_cast<int> (r.via)]) << "]";
                    first = false;
                }
                std::cout << "],\"report\":[";
                for (std::size_t e = 0; e < result.report.size(); ++e)
                {
                    const char* kinds[] = { "imported", "guessed", "limited", "notImported" };
                    std::cout << (e ? "," : "") << "[" << json (kinds[static_cast<int> (result.report[e].note)]) << ","
                              << json (result.report[e].text) << "]";
                }
                std::cout << "]";
            }
        }
        std::cout << "}";
    }
    std::cout << "]}\n";
    return true;          // pass/fail against the source is decided by the caller (bulk.js)
}

// ---------------------------------------------------------------- .polypreset
// The plug-in's number reader (plugin/SessionState.cpp readNumber).
bool readNumber (const std::string& text, double& result)
{
    if (text.empty() || text.size() > 64)
        return false;
    std::istringstream in (text);
    in.imbue (std::locale::classic());
    double v = 0.0;
    if (! (in >> std::noskipws >> v) || in.peek() != std::char_traits<char>::eof() || ! std::isfinite (v))
        return false;
    result = v;
    return true;
}

std::string attribute (const std::string& tag, const std::string& name)
{
    const std::string key = " " + name + "=\"";
    const auto at = tag.find (key);
    if (at == std::string::npos)
        return {};
    const auto from = at + key.size(), to = tag.find ('"', from);
    return to == std::string::npos ? std::string() : tag.substr (from, to - from);
}

bool checkPolypreset (const std::string& path, const std::string& text)
{
    using namespace synth;
    const auto& table = params::table();
    std::vector<std::string> problems;
    std::vector<bool> seen (table.size(), false);
    std::vector<float> values (table.size(), 0.0f);
    for (std::size_t i = 0; i < table.size(); ++i)
        values[i] = table[i].defaultValue;
    if (text.find ("<PolySynthPreset format=\"4\" engine=\"1\">") == std::string::npos)
        problems.push_back ("no <PolySynthPreset format=\"4\" engine=\"1\"> root");
    std::size_t at = 0;
    int routes = 0;
    std::vector<std::pair<int, int>> used;
    while ((at = text.find ('<', at)) != std::string::npos)
    {
        const auto end = text.find ('>', at);
        if (end == std::string::npos) { problems.push_back ("cut off"); break; }
        const std::string tag = text.substr (at, end - at + 1);
        at = end + 1;
        if (tag.rfind ("<P ", 0) == 0)
        {
            const std::string id = attribute (tag, "id"), value = attribute (tag, "value");
            const int index = params::indexOf (id);
            if (index < 0) { problems.push_back ("unknown id " + id); continue; }
            const auto& info = table[static_cast<std::size_t> (index)];
            if (! params::isInPreset (info)) { problems.push_back ("project-only id " + id); continue; }
            if (seen[static_cast<std::size_t> (index)]) problems.push_back ("repeated id " + id);
            seen[static_cast<std::size_t> (index)] = true;
            if (info.isChoice())
            {
                int found = -1;
                for (std::size_t c = 0; c < info.choices.size(); ++c)
                    if (value == info.choices[c].stored) found = static_cast<int> (c);
                if (found < 0) problems.push_back (id + ": \"" + value + "\" is not a stored choice");
                else values[static_cast<std::size_t> (index)] = static_cast<float> (found);
                continue;
            }
            double v = 0.0;
            if (! readNumber (value, v)) { problems.push_back (id + ": \"" + value + "\" is not a number"); continue; }
            const double inRange = v < info.minimum ? info.minimum : (v > info.maximum ? info.maximum : v);
            const float result = params::limit (info, static_cast<float> (inRange));
            if (std::abs (static_cast<double> (result) - v) > 1.0e-5 * (1.0 + std::abs (v)))
                problems.push_back (id + ": " + value + " would be repaired (outside the range or not a whole step)");
            values[static_cast<std::size_t> (index)] = result;
        }
        else if (tag.rfind ("<Route ", 0) == 0)
        {
            ++routes;
            double layer = 0.0, slot = 0.0;
            const int source = nameIndex (modSourceNames, attribute (tag, "source").c_str());
            const int dest = nameIndex (modDestNames, attribute (tag, "dest").c_str());
            const int via = nameIndex (modSourceNames, attribute (tag, "via").c_str());
            if (! readNumber (attribute (tag, "layer"), layer) || ! readNumber (attribute (tag, "slot"), slot)
                || layer != std::floor (layer) || slot != std::floor (slot) || layer < 1 || layer > numLayers
                || slot < 1 || slot > numRoutes || source <= 0 || dest <= 0 || via < 0)
                problems.push_back ("route would be skipped: " + tag);
            else
                used.emplace_back (static_cast<int> (layer), static_cast<int> (slot));
        }
    }
    int missing = 0;
    for (std::size_t i = 0; i < table.size(); ++i)
        if (params::isInPreset (table[i]) && ! seen[i])
            ++missing;
    if (missing > 0)
        problems.push_back (std::to_string (missing) + " preset parameters are missing (the plug-in would repair them)");
    for (const auto& [layer, slot] : used)
    {
        char id[32];
        std::snprintf (id, sizeof (id), "l%d_route%02d_depth", layer, slot);
        const int index = params::indexOf (id);
        if (index >= 0 && values[static_cast<std::size_t> (index)] == 0.0f)
            problems.push_back (std::string ("a used route with depth 0: ") + id);
    }
    std::cout << "{\"file\":" << json (path) << ",\"kind\":\"polypreset\",\"ok\":" << (problems.empty() ? "true" : "false")
              << ",\"routes\":" << routes << ",\"problems\":[";
    for (std::size_t i = 0; i < problems.size(); ++i)
        std::cout << (i ? "," : "") << json (problems[i]);
    std::cout << "]}\n";
    return problems.empty();
}
} // namespace

int main (int argc, char** argv)
{
    std::vector<std::string> files;
    int valuesFor = 0;
    for (int i = 1; i < argc; ++i)
    {
        const std::string a = argv[i];
        if (a == "--values" && i + 1 < argc)
            valuesFor = std::atoi (argv[++i]);
        else if (a == "--list" && i + 1 < argc)
        {
            std::string list;
            if (! readBytes (argv[++i], list)) { std::cerr << "cannot read the list " << argv[i] << "\n"; return 2; }
            std::istringstream lines (list);
            std::string line;
            while (std::getline (lines, line))
            {
                if (! line.empty() && line.back() == '\r') line.pop_back();
                if (! line.empty()) files.push_back (line);
            }
        }
        else if (a == "--version")
        {
            std::cout << "{\"validator\":1,\"parameters\":" << synth::params::count << ",\"presetParameters\":"
                      << synth::params::numPresetParameters << "}\n";
            return 0;
        }
        else
            files.push_back (a);
    }
    if (files.empty())
    {
        std::cerr << "usage: moogy_preset_validator [--values N] (--list files.txt | file...)\n";
        return 2;
    }
    bool all = true;
    for (const auto& f : files)
    {
        std::string bytes;
        if (! readBytes (f, bytes))
        {
            std::cout << "{\"file\":" << json (f) << ",\"error\":\"cannot read the file\"}\n";
            all = false;
            continue;
        }
        if (endsWith (f, ".polypreset")) all = checkPolypreset (f, bytes) && all;
        else all = checkM1p (f, bytes, valuesFor) && all;
    }
    return all ? 0 : 1;
}
