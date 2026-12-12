#ifndef FOSS_FINDER_H
#define FOSS_FINDER_H

#include <sqlite3.h>
#include <stdbool.h>
#include <stddef.h>

#define FOSS_DB_DEFAULT_PATH "./foss_games.db"
#define FOSS_FDROID_INDEX_URL "https://f-droid.org/repo/index-v2.json"

typedef struct {
    sqlite3_int64 id;
    char *package_name;
    char *name;
    char *categories;
    char *summary;
    char *description;
    char *license;
    char *source_url;
    char *fdroid_url;
} foss_game_t;

int foss_finder_sync(const char *db_path);

int foss_finder_search(const char *db_path,
                       const char *query,
                       int limit,
                       foss_game_t **out_games);

bool foss_finder_get_by_id(const char *db_path,
                           sqlite3_int64 id,
                           foss_game_t *out_game);

void foss_finder_free_game(foss_game_t *game);
void foss_finder_free_games(foss_game_t *games, size_t count);

#ifdef FOSS_FINDER_IMPL
#undef FOSS_FINDER_IMPL

#include <ctype.h>
#include <curl/curl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* -------------------------------------------------------------------------- */
/* CURL Download into facil.io dynamic string                                 */
/* -------------------------------------------------------------------------- */

static size_t foss___curl_write_cb(void *contents, size_t size, size_t nmemb, void *userp) {
    size_t realsize = size * nmemb;
    fio_str_info_s *buf = (fio_str_info_s *)userp;
    fio_string_write(buf, FIO_STRING_REALLOC, (const char *)contents, realsize);
    return buf->buf ? realsize : 0;
}

static fio_str_info_s foss___download_index(const char *url) {
    fio_str_info_s out = {0};
    CURL *curl = curl_easy_init();
    if (!curl) return out;

    curl_easy_setopt(curl, CURLOPT_URL, url);
    curl_easy_setopt(curl, CURLOPT_USERAGENT, "FOSSGameFinder-C17/1.0");
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, foss___curl_write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, (void *)&out);
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 30L);
    curl_easy_setopt(curl, CURLOPT_LOW_SPEED_LIMIT, 1024L);
    curl_easy_setopt(curl, CURLOPT_LOW_SPEED_TIME, 30L);

    printf("[foss_finder] Downloading F-Droid index...\n");
    CURLcode res = curl_easy_perform(curl);
    curl_easy_cleanup(curl);

    if (res != CURLE_OK) {
        fprintf(stderr, "[foss_finder] curl failed: %s\n", curl_easy_strerror(res));
        if (out.buf) FIO_MEM_FREE(out.buf, out.capa);
        return (fio_str_info_s){0};
    }
    return out;
}

/* -------------------------------------------------------------------------- */
/* FIOBJ JSON Parsing & SQLite Population                                     */
/* -------------------------------------------------------------------------- */

static bool foss___contains_icase(const char *hay, size_t hlen, const char *needle) {
    size_t nlen = strlen(needle);
    if (!hay || hlen < nlen) return false;
    for (size_t i = 0; i <= hlen - nlen; i++) {
        size_t j = 0;
        while (j < nlen && tolower((unsigned char)hay[i + j]) == tolower((unsigned char)needle[j])) {
            j++;
        }
        if (j == nlen) return true;
    }
    return false;
}

static FIOBJ foss___hash_get_cstr(FIOBJ map, const char *key, size_t key_len) {
    if (!FIOBJ_TYPE_IS(map, FIOBJ_T_HASH)) return FIOBJ_INVALID;
    FIOBJ k = fiobj_str_new();
    fiobj_str_write(k, key, key_len);
    FIOBJ val = fiobj_hash_get(map, k);
    fiobj_free(k);
    return val;
}

static int foss___first_str_cb(fiobj_each_s *e) {
    if (FIOBJ_TYPE_IS(e->value, FIOBJ_T_STRING)) {
        *(fio_str_info_s *)e->udata = fiobj_str2cstr(e->value);
        return -1; /* stop iteration */
    }
    return 0;
}

/* Extracts 'en-US', 'en', or first available localized string from a FIOBJ hash */
static fio_str_info_s foss___get_localized_text(FIOBJ obj, fio_str_info_s fallback) {
    if (!FIOBJ_TYPE_IS(obj, FIOBJ_T_HASH)) return fallback;

    FIOBJ v = foss___hash_get_cstr(obj, "en-US", 5);
    if (FIOBJ_TYPE_IS(v, FIOBJ_T_STRING)) return fiobj_str2cstr(v);

    v = foss___hash_get_cstr(obj, "en", 2);
    if (FIOBJ_TYPE_IS(v, FIOBJ_T_STRING)) return fiobj_str2cstr(v);

    fio_str_info_s first_str = fallback;
    fiobj_each1(obj, foss___first_str_cb, &first_str, 0);
    return first_str;
}

typedef struct {
    fio_str_info_s cat_buf;
    bool is_game;
} foss_cat_ctx_t;

static int foss___cat_each_cb(fiobj_each_s *e) {
    if (!FIOBJ_TYPE_IS(e->value, FIOBJ_T_STRING)) return 0;
    foss_cat_ctx_t *cctx = (foss_cat_ctx_t *)e->udata;
    fio_str_info_s cstr = fiobj_str2cstr(e->value);

    if (cctx->cat_buf.len > 0) {
        fio_string_write(&cctx->cat_buf, FIO_STRING_REALLOC, ", ", 2);
    }
    fio_string_write(&cctx->cat_buf, FIO_STRING_REALLOC, cstr.buf, cstr.len);

    if (foss___contains_icase(cstr.buf, cstr.len, "game") &&
        !foss___contains_icase(cstr.buf, cstr.len, "helper")) {
        cctx->is_game = true;
    }
    return 0;
}

typedef struct {
    sqlite3_stmt *stmt;
    int game_count;
} foss_pkg_iter_ctx_t;

static int foss___pkg_each_cb(fiobj_each_s *e) {
    foss_pkg_iter_ctx_t *pctx = (foss_pkg_iter_ctx_t *)e->udata;

    if (!FIOBJ_TYPE_IS(e->key, FIOBJ_T_STRING) || !FIOBJ_TYPE_IS(e->value, FIOBJ_T_HASH)) {
        return 0;
    }

    fio_str_info_s pkg_id = fiobj_str2cstr(e->key);
    FIOBJ metadata = foss___hash_get_cstr(e->value, "metadata", 8);
    FIOBJ categories = foss___hash_get_cstr(metadata, "categories", 10);

    if (!FIOBJ_TYPE_IS(categories, FIOBJ_T_ARRAY)) return 0;

    foss_cat_ctx_t cctx = {0};
    fiobj_each1(categories, foss___cat_each_cb, &cctx, 0);

    if (cctx.is_game) {
        fio_str_info_s name = foss___get_localized_text(
            foss___hash_get_cstr(metadata, "name", 4), pkg_id);
        fio_str_info_s summary = foss___get_localized_text(
            foss___hash_get_cstr(metadata, "summary", 7),
            FIO_STR_INFO2("No summary", 10));
        fio_str_info_s desc = foss___get_localized_text(
            foss___hash_get_cstr(metadata, "description", 11),
            FIO_STR_INFO2("", 0));

        FIOBJ lic_obj = foss___hash_get_cstr(metadata, "license", 7);
        fio_str_info_s license = FIOBJ_TYPE_IS(lic_obj, FIOBJ_T_STRING)
            ? fiobj_str2cstr(lic_obj)
            : FIO_STR_INFO2("Unknown", 7);

        FIOBJ src_obj = foss___hash_get_cstr(metadata, "sourceCode", 10);
        fio_str_info_s source_url = FIOBJ_TYPE_IS(src_obj, FIOBJ_T_STRING)
            ? fiobj_str2cstr(src_obj)
            : FIO_STR_INFO2("", 0);

        char fdroid_url[512];
        int fd_len = snprintf(fdroid_url, sizeof(fdroid_url),
                              "https://f-droid.org/packages/%.*s/",
                              (int)pkg_id.len, pkg_id.buf);

        sqlite3_stmt *stmt = pctx->stmt;
        sqlite3_bind_text(stmt, 1, pkg_id.buf, (int)pkg_id.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 2, name.buf, (int)name.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 3, cctx.cat_buf.buf ? cctx.cat_buf.buf : "", (int)cctx.cat_buf.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 4, summary.buf, (int)summary.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 5, desc.buf, (int)desc.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 6, license.buf, (int)license.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 7, source_url.buf, (int)source_url.len, SQLITE_STATIC);
        sqlite3_bind_text(stmt, 8, fdroid_url, fd_len > 0 ? fd_len : -1, SQLITE_STATIC);

        if (sqlite3_step(stmt) == SQLITE_DONE) {
            pctx->game_count++;
        }
        sqlite3_reset(stmt);
        sqlite3_clear_bindings(stmt);
    }

    if (cctx.cat_buf.buf) FIO_MEM_FREE(cctx.cat_buf.buf, cctx.cat_buf.capa);
    return 0;
}

static bool foss___build_database(const char *db_path, fio_str_info_s json_data) {
    printf("[foss_finder] Parsing JSON with FIOBJ and building %s...\n", db_path);

    size_t consumed = 0;
    FIOBJ root = fiobj_json_parse(json_data, &consumed);
    if (!FIOBJ_TYPE_IS(root, FIOBJ_T_HASH)) {
        fprintf(stderr, "[foss_finder] Failed to parse JSON index.\n");
        fiobj_free(root);
        return false;
    }

    sqlite3 *db = NULL;
    if (sqlite3_open(db_path, &db) != SQLITE_OK) {
        fprintf(stderr, "[foss_finder] Cannot open SQLite DB: %s\n", sqlite3_errmsg(db));
        fiobj_free(root);
        return false;
    }

    const char *schema_sql =
        "PRAGMA journal_mode = WAL;"
        "PRAGMA synchronous = NORMAL;"
        "DROP TABLE IF EXISTS games_fts;"
        "DROP TABLE IF EXISTS games;"
        "CREATE TABLE games ("
        "  id INTEGER PRIMARY KEY AUTOINCREMENT,"
        "  package_name TEXT,"
        "  name TEXT,"
        "  categories TEXT,"
        "  summary TEXT,"
        "  description TEXT,"
        "  license TEXT,"
        "  source_url TEXT,"
        "  fdroid_url TEXT"
        ");"
        "CREATE VIRTUAL TABLE games_fts USING fts5("
        "  name, categories, summary, description,"
        "  content='games', content_rowid='id'"
        ");";

    char *err_msg = NULL;
    if (sqlite3_exec(db, schema_sql, NULL, NULL, &err_msg) != SQLITE_OK) {
        fprintf(stderr, "[foss_finder] Schema error: %s\n", err_msg);
        sqlite3_free(err_msg);
        sqlite3_close(db);
        fiobj_free(root);
        return false;
    }

    sqlite3_exec(db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);

    const char *insert_sql =
        "INSERT INTO games (package_name, name, categories, summary, description, license, source_url, fdroid_url) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?);";

    foss_pkg_iter_ctx_t pctx = {0};
    if (sqlite3_prepare_v2(db, insert_sql, -1, &pctx.stmt, NULL) != SQLITE_OK) {
        fprintf(stderr, "[foss_finder] Prepare error: %s\n", sqlite3_errmsg(db));
        sqlite3_close(db);
        fiobj_free(root);
        return false;
    }

    FIOBJ packages = foss___hash_get_cstr(root, "packages", 8);
    if (FIOBJ_TYPE_IS(packages, FIOBJ_T_HASH)) {
        fiobj_each1(packages, foss___pkg_each_cb, &pctx, 0);
    }

    sqlite3_finalize(pctx.stmt);

    const char *fts_populate_sql =
        "INSERT INTO games_fts(rowid, name, categories, summary, description) "
        "SELECT id, name, categories, summary, description FROM games;";
    sqlite3_exec(db, fts_populate_sql, NULL, NULL, NULL);
    sqlite3_exec(db, "COMMIT;", NULL, NULL, NULL);

    printf("[foss_finder] Saved %d FOSS games to %s.\n", pctx.game_count, db_path);
    sqlite3_close(db);
    fiobj_free(root);
    return true;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

int foss_finder_sync(const char *db_path) {
    const char *path = (db_path && db_path[0]) ? db_path : FOSS_DB_DEFAULT_PATH;
    curl_global_init(CURL_GLOBAL_DEFAULT);

    fio_str_info_s json_data = foss___download_index(FOSS_FDROID_INDEX_URL);
    if (!json_data.buf || json_data.len == 0) {
        curl_global_cleanup();
        return -1;
    }

    bool ok = foss___build_database(path, json_data);
    FIO_MEM_FREE(json_data.buf, json_data.capa);
    curl_global_cleanup();
    return ok ? 0 : -1;
}

static char *foss___strdup_col(sqlite3_stmt *stmt, int col) {
    const unsigned char *txt = sqlite3_column_text(stmt, col);
    if (!txt) return strdup("");
    return strdup((const char *)txt);
}

static void foss___populate_row(sqlite3_stmt *stmt, foss_game_t *out) {
    out->id           = sqlite3_column_int64(stmt, 0);
    out->package_name = foss___strdup_col(stmt, 1);
    out->name         = foss___strdup_col(stmt, 2);
    out->categories   = foss___strdup_col(stmt, 3);
    out->summary      = foss___strdup_col(stmt, 4);
    out->description  = foss___strdup_col(stmt, 5);
    out->license      = foss___strdup_col(stmt, 6);
    out->source_url   = foss___strdup_col(stmt, 7);
    out->fdroid_url   = foss___strdup_col(stmt, 8);
}

int foss_finder_search(const char *db_path,
                       const char *query,
                       int limit,
                       foss_game_t **out_games) {
    if (!out_games) return -1;
    *out_games = NULL;
    if (limit <= 0) limit = 50;

    const char *path = (db_path && db_path[0]) ? db_path : FOSS_DB_DEFAULT_PATH;
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(path, &db, SQLITE_OPEN_READONLY, NULL) != SQLITE_OK) {
        if (db) sqlite3_close(db);
        return -1;
    }

    const bool has_query = (query && query[0] != '\0');
    const char *sql = has_query
        ? "SELECT g.id, g.package_name, g.name, g.categories, g.summary, "
          "       g.description, g.license, g.source_url, g.fdroid_url "
          "FROM games_fts f "
          "JOIN games g ON f.rowid = g.id "
          "WHERE games_fts MATCH ? "
          "ORDER BY rank LIMIT ?;"
        : "SELECT id, package_name, name, categories, summary, "
          "       description, license, source_url, fdroid_url "
          "FROM games "
          "ORDER BY name COLLATE NOCASE ASC LIMIT ?;";

    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) {
        sqlite3_close(db);
        return -1;
    }

    if (has_query) {
        sqlite3_bind_text(stmt, 1, query, -1, SQLITE_STATIC);
        sqlite3_bind_int(stmt, 2, limit);
    } else {
        sqlite3_bind_int(stmt, 1, limit);
    }

    foss_game_t *arr = calloc((size_t)limit, sizeof(foss_game_t));
    if (!arr) {
        sqlite3_finalize(stmt);
        sqlite3_close(db);
        return -1;
    }

    int count = 0;
    while (count < limit && sqlite3_step(stmt) == SQLITE_ROW) {
        foss___populate_row(stmt, &arr[count++]);
    }

    sqlite3_finalize(stmt);
    sqlite3_close(db);

    if (count == 0) {
        free(arr);
        return 0;
    }
    *out_games = arr;
    return count;
}

bool foss_finder_get_by_id(const char *db_path,
                           sqlite3_int64 id,
                           foss_game_t *out_game) {
    if (!out_game || id <= 0) return false;
    memset(out_game, 0, sizeof(*out_game));

    const char *path = (db_path && db_path[0]) ? db_path : FOSS_DB_DEFAULT_PATH;
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(path, &db, SQLITE_OPEN_READONLY, NULL) != SQLITE_OK) {
        if (db) sqlite3_close(db);
        return false;
    }

    const char *sql =
        "SELECT id, package_name, name, categories, summary, "
        "       description, license, source_url, fdroid_url "
        "FROM games WHERE id = ?;";

    sqlite3_stmt *stmt = NULL;
    bool found = false;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(stmt, 1, id);
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            foss___populate_row(stmt, out_game);
            found = true;
        }
        sqlite3_finalize(stmt);
    }

    sqlite3_close(db);
    return found;
}

void foss_finder_free_game(foss_game_t *game) {
    if (!game) return;
    free(game->package_name);
    free(game->name);
    free(game->categories);
    free(game->summary);
    free(game->description);
    free(game->license);
    free(game->source_url);
    free(game->fdroid_url);
    memset(game, 0, sizeof(*game));
}

void foss_finder_free_games(foss_game_t *games, size_t count) {
    if (!games) return;
    for (size_t i = 0; i < count; i++) {
        foss_finder_free_game(&games[i]);
    }
    free(games);
}

#endif /* FOSS_FINDER_IMPL */
#endif /* FOSS_FINDER_H */
