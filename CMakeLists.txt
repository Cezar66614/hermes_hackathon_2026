cmake_minimum_required(VERSION 4.3.1)
project(experience_garden C)

set(
        PROG_SRCS

        src/main.c
)

set(CMAKE_C_STANDARD 17)
set(CMAKE_C_STANDARD_REQUIRED ON)

add_executable(${PROJECT_NAME} ${PROG_SRCS})

# Copy web/ assets into the executable's directory whenever any web file changes
file(GLOB_RECURSE WEB_ASSETS CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/src/web/*")
add_custom_target(copy_web_assets ALL
        COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:${PROJECT_NAME}>/web"
        COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${CMAKE_SOURCE_DIR}/src/web"
        "$<TARGET_FILE_DIR:${PROJECT_NAME}>/web"
        DEPENDS ${WEB_ASSETS}
        COMMENT "Syncing web assets to build directory"
)
add_dependencies(${PROJECT_NAME} copy_web_assets)

# Pass the exact runtime path to C (falls back to "./web" if undefined)
target_compile_definitions(${PROJECT_NAME} PRIVATE
        ADMIN_WEB_DIR="$<TARGET_FILE_DIR:${PROJECT_NAME}>/web"
)

target_link_libraries(${PROJECT_NAME} PRIVATE m pthread sqlite3)

find_package(OpenSSL REQUIRED)
target_compile_definitions(${PROJECT_NAME} PRIVATE HAVE_OPENSSL)
target_link_libraries(${PROJECT_NAME} PRIVATE OpenSSL::SSL OpenSSL::Crypto)

find_package(CURL REQUIRED)
target_link_libraries(${PROJECT_NAME} PRIVATE CURL::libcurl)

target_link_libraries(${PROJECT_NAME} PRIVATE ws2_32 bcrypt crypt32)

target_compile_options(${PROJECT_NAME} PRIVATE -Wall -Wextra -pedantic)
target_compile_options(${PROJECT_NAME} PRIVATE -Wno-unused-variable -Wno-unused-parameter -Wno-unused-function)