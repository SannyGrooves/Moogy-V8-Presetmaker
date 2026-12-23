# The preset validator. Compiles the plug-in's core sources in place, read-only:
#   ../../Moogy-V8-1.3/core   (nothing is copied or changed there; objects go into this build folder)
#
#   cmake -S validator -B build/validator
#   cmake --build build/validator --config Release
cmake_minimum_required(VERSION 3.22)
project(MoogyPresetValidator LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(MOOGY_PLUGIN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../Moogy-V8-1.3" CACHE PATH "The Moogy-V8 1.3 plug-in folder (read only)")
if(NOT EXISTS "${MOOGY_PLUGIN_DIR}/core/CMakeLists.txt")
    message(FATAL_ERROR "Moogy-V8 core not found at ${MOOGY_PLUGIN_DIR}/core. Set MOOGY_PLUGIN_DIR.")
endif()

# The plug-in's own core library target (synth_core), built into this build tree.
add_subdirectory("${MOOGY_PLUGIN_DIR}/core" synth_core)

add_executable(moogy_preset_validator main.cpp)
target_link_libraries(moogy_preset_validator PRIVATE synth_core)
if(MSVC)
    target_compile_options(moogy_preset_validator PRIVATE /W4 /utf-8)
else()
    target_compile_options(moogy_preset_validator PRIVATE -Wall -Wextra)
endif()
