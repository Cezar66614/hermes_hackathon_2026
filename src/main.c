#define FIO_EVERYTHING
#include "../lib/cstl/fio-stl.h"

#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define DATABASE_IMPL
#include "database.h"


static database_t db;

/* -------------------------------------------------------------------------- */
/* Route Tables                                                               */
/* -------------------------------------------------------------------------- */

typedef struct {
    const char *segment;
    size_t len;
    enum database_query query;
} route_entry_t;

#define ROUTE_ENTRY(str, q) { (str), sizeof(str) - 1, (q) }

static const route_entry_t tag_routes[] = {
    ROUTE_ENTRY("short", DATABASE_QUERY_GET_GAMES_SHORT),
    ROUTE_ENTRY("mid",   DATABASE_QUERY_GET_GAMES_MID),
    ROUTE_ENTRY("long",  DATABASE_QUERY_GET_GAMES_LONG),
    ROUTE_ENTRY("daily", DATABASE_QUERY_GET_GAMES_DAILY),
};

static const route_entry_t field_routes[] = {
    ROUTE_ENTRY("name",        DATABASE_QUERY_GET_GAME_NAME),
    ROUTE_ENTRY("icon",        DATABASE_QUERY_GET_GAME_ICON),
    ROUTE_ENTRY("description", DATABASE_QUERY_GET_GAME_DESCRIPTION),
    ROUTE_ENTRY("time",        DATABASE_QUERY_GET_GAME_TIME),
    ROUTE_ENTRY("download",    DATABASE_QUERY_GET_GAME_DOWNLOAD),
};

#define ARRAY_LEN(arr) (sizeof(arr) / sizeof((arr)[0]))

/* -------------------------------------------------------------------------- */
/* HTTP & Encoding Helpers                                                    */
/* -------------------------------------------------------------------------- */

static void send_json(fio_http_s *h, const int status, const char *buf, const size_t len) {
    fio_http_status_set(h, status);
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("content-type", 12),
                                 FIO_STR_INFO2("application/json", 16));
    fio_http_write(h, .buf = buf, .len = len, .copy = 0);
}

static char *json_escape_string(const char *str) {
    if (!str) return NULL;

    size_t extra = 0;
    for (const char *p = str; *p; p++) {
        const unsigned char c = (unsigned char)*p;
        if (c == '"' || c == '\\' || c < 0x20) {
            extra += 5; /* worst-case \u00XX */
        }
    }

    const size_t len = strlen(str);
    char *out = malloc(len + extra + 1);
    if (!out) return NULL;

    char *dst = out;
    for (const char *p = str; *p; p++) {
        const unsigned char c = (unsigned char)*p;
        switch (c) {
            case '"':  *dst++ = '\\'; *dst++ = '"';  break;
            case '\\': *dst++ = '\\'; *dst++ = '\\'; break;
            case '\b': *dst++ = '\\'; *dst++ = 'b';  break;
            case '\f': *dst++ = '\\'; *dst++ = 'f';  break;
            case '\n': *dst++ = '\\'; *dst++ = 'n';  break;
            case '\r': *dst++ = '\\'; *dst++ = 'r';  break;
            case '\t': *dst++ = '\\'; *dst++ = 't';  break;
            default:
                if (c < 0x20) {
                    dst += sprintf(dst, "\\u%04x", c);
                } else {
                    *dst++ = (char)c;
                }
                break;
        }
    }
    *dst = '\0';
    return out;
}
static char *base64_encode(const uint8_t *data, const size_t len) {
    static const char tbl[] =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    const size_t out_len = 4 * ((len + 2) / 3);
    char *out = malloc(out_len + 1);
    if (!out) return NULL;

    size_t i = 0, j = 0;
    while (i + 2 < len) {
        const uint32_t triple = ((uint32_t)data[i] << 16) |
                          ((uint32_t)data[i + 1] << 8) |
                          (uint32_t)data[i + 2];
        out[j++] = tbl[(triple >> 18) & 0x3F];
        out[j++] = tbl[(triple >> 12) & 0x3F];
        out[j++] = tbl[(triple >> 6)  & 0x3F];
        out[j++] = tbl[triple         & 0x3F];
        i += 3;
    }

    if (i < len) {
        uint32_t triple = (uint32_t)data[i] << 16;
        if (i + 1 < len) triple |= (uint32_t)data[i + 1] << 8;

        out[j++] = tbl[(triple >> 18) & 0x3F];
        out[j++] = tbl[(triple >> 12) & 0x3F];
        out[j++] = (i + 1 < len) ? tbl[(triple >> 6) & 0x3F] : '=';
        out[j++] = '=';
    }

    out[j] = '\0';
    return out;
}

/* -------------------------------------------------------------------------- */
/* Unified Database Query Execution                                           */
/* -------------------------------------------------------------------------- */

typedef enum {
    FIELD_VAL_NONE = 0, /* Row not found */
    FIELD_VAL_NULL,     /* Column is SQL NULL */
    FIELD_VAL_INT,
    FIELD_VAL_TEXT,
    FIELD_VAL_BLOB,
    FIELD_VAL_ERROR
} field_val_type_t;

typedef struct {
    field_val_type_t type;
    union {
        sqlite3_int64 i64;
        char *str;
    } data;
} game_field_result_t;

/* Fetches a single column value for `game_id` using `query`. */
static game_field_result_t db_fetch_game_field(database_t *database,
                                               const enum database_query query,
                                               const sqlite3_int64 game_id) {
    game_field_result_t res = { .type = FIELD_VAL_ERROR, .data.i64 = 0 };
    if (!database || query >= DATABASE_QUERY_COUNT) return res;

    pthread_mutex_lock(&database->lock);
    sqlite3_stmt *stmt = database->queries[query];

    if (sqlite3_bind_int64(stmt, 1, game_id) != SQLITE_OK) {
        fprintf(stderr, "Bind failed: %s\n", sqlite3_errmsg(database->handle));
        goto cleanup;
    }

    const int rc = sqlite3_step(stmt);
    if (rc == SQLITE_DONE) {
        res.type = FIELD_VAL_NONE;
        goto cleanup;
    }
    if (rc != SQLITE_ROW) {
        fprintf(stderr, "Step failed: %s\n", sqlite3_errmsg(database->handle));
        goto cleanup;
    }

    switch (sqlite3_column_type(stmt, 0)) {
        case SQLITE_NULL:
            res.type = FIELD_VAL_NULL;
            break;

        case SQLITE_INTEGER:
            res.type = FIELD_VAL_INT;
            res.data.i64 = sqlite3_column_int64(stmt, 0);
            break;

        case SQLITE_TEXT: {
            const char *txt = (const char *)sqlite3_column_text(stmt, 0);
            char *escaped = json_escape_string(txt ? txt : "");
            if (escaped) {
                res.type = FIELD_VAL_TEXT;
                res.data.str = escaped;
            }
            break;
        }

        case SQLITE_BLOB: {
            const void *blob = sqlite3_column_blob(stmt, 0);
            const int bytes = sqlite3_column_bytes(stmt, 0);
            if (bytes <= 0 || !blob) {
                res.type = FIELD_VAL_NULL;
            } else {
                char *b64 = base64_encode((const uint8_t *)blob, (size_t)bytes);
                if (b64) {
                    res.type = FIELD_VAL_BLOB;
                    res.data.str = b64;
                }
            }
            break;
        }

        default:
            break;
    }

cleanup:
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    pthread_mutex_unlock(&database->lock);
    return res;
}

/* -------------------------------------------------------------------------- */
/* Unified HTTP Handlers                                                      */
/* -------------------------------------------------------------------------- */

static void handle_games_by_tag(fio_http_s *h, const enum database_query query) {
    size_t cap = 256;
    size_t len = 0;
    char *buf = malloc(cap);
    if (!buf) {
        fio_http_send_error_response(h, 500);
        return;
    }

    len += (size_t)snprintf(buf, cap, "{\"id\":[");

    pthread_mutex_lock(&db.lock);
    sqlite3_stmt *stmt = db.queries[query];
    sqlite3_reset(stmt);

    bool first = true;
    int rc;
    while ((rc = sqlite3_step(stmt)) == SQLITE_ROW) {
        const sqlite3_int64 id = sqlite3_column_int64(stmt, 0);
        if (len + 32 >= cap) {
            cap *= 2;
            char *tmp = realloc(buf, cap);
            if (!tmp) {
                rc = SQLITE_NOMEM;
                break;
            }
            buf = tmp;
        }
        len += (size_t)snprintf(buf + len, cap - len, "%s%lld",
                                first ? "" : ",", (long long)id);
        first = false;
    }
    sqlite3_reset(stmt);
    pthread_mutex_unlock(&db.lock);

    if (rc != SQLITE_DONE) {
        free(buf);
        send_json(h, 500, "{\"error\":\"db query failed\"}", 27);
        return;
    }

    len += (size_t)snprintf(buf + len, cap - len, "]}");
    send_json(h, 200, buf, len);
    free(buf);
}

static void handle_game_field(fio_http_s *h,
                              const sqlite3_int64 game_id,
                              const route_entry_t *field) {
    const game_field_result_t res = db_fetch_game_field(&db, field->query, game_id);

    switch (res.type) {
        case FIELD_VAL_NONE:
            send_json(h, 404, "{\"error\":\"game not found\"}", 26);
            return;

        case FIELD_VAL_ERROR:
            send_json(h, 500, "{\"error\":\"db query failed\"}", 27);
            return;

        case FIELD_VAL_NULL: {
            char buf[128];
            const int len = snprintf(buf, sizeof(buf),
                               "{\"id\":%lld,\"%s\":null}",
                               (long long)game_id, field->segment);
            send_json(h, 200, buf, (size_t)len);
            return;
        }

        case FIELD_VAL_INT: {
            char buf[128];
            const int len = snprintf(buf, sizeof(buf),
                               "{\"id\":%lld,\"%s\":%lld}",
                               (long long)game_id, field->segment, (long long)res.data.i64);
            send_json(h, 200, buf, (size_t)len);
            return;
        }

        case FIELD_VAL_TEXT:
        case FIELD_VAL_BLOB: {
            const size_t cap = strlen(res.data.str) + field->len + 64;
            char *buf = malloc(cap);
            if (!buf) {
                free(res.data.str);
                fio_http_send_error_response(h, 500);
                return;
            }
            const int len = snprintf(buf, cap,
                               "{\"id\":%lld,\"%s\":\"%s\"}",
                               (long long)game_id, field->segment, res.data.str);
            free(res.data.str);
            send_json(h, 200, buf, (size_t)len);
            free(buf);
            return;
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Router                                                                     */
/* -------------------------------------------------------------------------- */

static bool parse_positive_id(const char *buf, const size_t len, sqlite3_int64 *out_id) {
    if (len == 0 || len >= 24) return false;

    char tmp[24];
    memcpy(tmp, buf, len);
    tmp[len] = '\0';

    char *endptr = NULL;
    errno = 0;
    const long long val = strtoll(tmp, &endptr, 10);
    if (errno != 0 || endptr != tmp + len || val <= 0) return false;

    *out_id = (sqlite3_int64)val;
    return true;
}

static void on_http_request(fio_http_s *h) {
    const fio_str_info_s method = fio_http_method(h);
    if (method.len != 3 || memcmp(method.buf, "GET", 3) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    const fio_str_info_s path = fio_http_path(h);

    /* 1. Single-segment route: /games/<tag> */
    const char games_prefix[] = "/games/";
    const size_t games_prefix_len = sizeof(games_prefix) - 1;

    if (path.len > games_prefix_len && memcmp(path.buf, games_prefix, games_prefix_len) == 0) {
        const char *tag_seg = path.buf + games_prefix_len;
        const size_t tag_len = path.len - games_prefix_len;

        /* Reject extra slashes like /games/short/extra */
        if (memchr(tag_seg, '/', tag_len) != NULL) {
            fio_http_send_error_response(h, 404);
            return;
        }

        for (size_t i = 0; i < ARRAY_LEN(tag_routes); i++) {
            if (tag_len == tag_routes[i].len &&
                memcmp(tag_seg, tag_routes[i].segment, tag_len) == 0) {
                handle_games_by_tag(h, tag_routes[i].query);
                return;
            }
        }

        fio_http_send_error_response(h, 404);
        return;
    }

    /* 2. Two-segment route: /game/<id>/<field> */
    const char game_prefix[] = "/game/";
    const size_t game_prefix_len = sizeof(game_prefix) - 1;

    if (path.len > game_prefix_len && memcmp(path.buf, game_prefix, game_prefix_len) == 0) {
        const char *sub = path.buf + game_prefix_len;
        const size_t sub_len = path.len - game_prefix_len;
        const char *slash = memchr(sub, '/', sub_len);

        if (!slash) {
            fio_http_send_error_response(h, 404);
            return;
        }

        const size_t id_len = (size_t)(slash - sub);
        const char *field_seg = slash + 1;
        const size_t field_len = sub_len - id_len - 1;

        /* Reject extra trailing slashes like /game/1/name/extra */
        if (field_len == 0 || memchr(field_seg, '/', field_len) != NULL) {
            fio_http_send_error_response(h, 404);
            return;
        }

        sqlite3_int64 game_id = 0;
        if (!parse_positive_id(sub, id_len, &game_id)) {
            send_json(h, 400, "{\"error\":\"invalid game id\"}", 27);
            return;
        }

        for (size_t i = 0; i < ARRAY_LEN(field_routes); i++) {
            if (field_len == field_routes[i].len &&
                memcmp(field_seg, field_routes[i].segment, field_len) == 0) {
                handle_game_field(h, game_id, &field_routes[i]);
                return;
            }
        }

        fio_http_send_error_response(h, 404);
        return;
    }

    fio_http_send_error_response(h, 404);
}

/* -------------------------------------------------------------------------- */
/* Lifecycle & Entry Point                                                    */
/* -------------------------------------------------------------------------- */

// ReSharper disable once CppParameterMayBeConstPtrOrRef
static void on_server_stop(void *arg) { (void)arg;
    database_free(&db);
    printf("Database closed cleanly.\n");
}


static void seed_mock_data(database_t *database) {
    const char *mock_sql =
        "BEGIN TRANSACTION;"
        "INSERT OR IGNORE INTO games (name, description, icon, time, download) VALUES "
        "  ('Coffee Break Dash', 'A fast 5-minute arcade runner.', NULL, 300, 'https://example.com/dl/coffee-dash.zip'),"
        "  ('Pocket Tactics', 'Quick turn-based skirmishes.', NULL, 600, 'https://example.com/dl/pocket-tactics.zip'),"
        "  ('Valley of Echoes', 'A 30-minute narrative puzzle adventure.', NULL, 1800, 'https://example.com/dl/valley-echoes.zip'),"
        "  ('Starfall Odyssey', 'An epic multi-hour space RPG.', NULL, 14400, 'https://example.com/dl/starfall-odyssey.zip');"
        "INSERT OR IGNORE INTO game_tag (game_id, tag_id) VALUES "
        "  ((SELECT id FROM games WHERE name = 'Coffee Break Dash'), (SELECT id FROM tags WHERE name = 'short')),"
        "  ((SELECT id FROM games WHERE name = 'Pocket Tactics'),    (SELECT id FROM tags WHERE name = 'short')),"
        "  ((SELECT id FROM games WHERE name = 'Valley of Echoes'),  (SELECT id FROM tags WHERE name = 'mid')),"
        "  ((SELECT id FROM games WHERE name = 'Starfall Odyssey'),  (SELECT id FROM tags WHERE name = 'long')),"
        "  ((SELECT id FROM games WHERE name = 'Coffee Break Dash'), (SELECT id FROM tags WHERE name = 'daily'));"
        "COMMIT;";

    char *err_msg = NULL;
    pthread_mutex_lock(&database->lock);
    if (sqlite3_exec(database->handle, mock_sql, NULL, NULL, &err_msg) != SQLITE_OK) {
        fprintf(stderr, "Mock data insertion failed: %s\n", err_msg);
        sqlite3_free(err_msg);
        sqlite3_exec(database->handle, "ROLLBACK;", NULL, NULL, NULL);
    }
    pthread_mutex_unlock(&database->lock);
}

int main(void) {
    if (database_init(&db, "./experience_garden.db") != 0) {
        fprintf(stderr, "Database initialization failed\n");
        return 1;
    }
    seed_mock_data(&db);

    fio_state_callback_add(FIO_CALL_AT_EXIT, on_server_stop, NULL);
    if (!fio_http_listen("http://127.0.0.1:3000", .on_http = on_http_request)) {
        perror("Failed to start HTTP server");
        database_free(&db);
        return 1;
    }
    fio_io_start(4);
    return 0;
}
