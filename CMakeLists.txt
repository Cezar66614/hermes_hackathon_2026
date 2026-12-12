cmake_minimum_required(VERSION 4.4)
project(experience_garden C)

set(
        PROG_SRCS

        src/main.c
)

set(CMAKE_C_STANDARD 17)
set(CMAKE_C_STANDARD_REQUIRED ON)

add_executable(${PROJECT_NAME} ${PROG_SRCS})


target_link_libraries(${PROJECT_NAME} PRIVATE m pthread sqlite3)

find_package(OpenSSL REQUIRED)
target_compile_definitions(${PROJECT_NAME} PRIVATE HAVE_OPENSSL)
target_link_libraries(${PROJECT_NAME} PRIVATE OpenSSL::SSL OpenSSL::Crypto)


target_compile_options(${PROJECT_NAME} PRIVATE -Wall -Wextra -pedantic)
target_compile_options(${PROJECT_NAME} PRIVATE -Wno-unused-variable -Wno-unused-parameter -Wno-unused-function)