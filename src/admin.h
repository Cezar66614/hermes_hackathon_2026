#ifndef ADMIN_H
#define ADMIN_H

void admin_handle_admin_css(fio_http_s *h);
void admin_handle_admin(fio_http_s *h, database_t *db);
void admin_handle_admin_game(fio_http_s *h, database_t *db);
void admin_handle_admin_game_delete(fio_http_s *h, database_t *db);
void admin_handle_admin_tag(fio_http_s *h, database_t *db);
void admin_handle_admin_tag_delete(fio_http_s *h, database_t *db);
void admin_handle_admin_login(fio_http_s *h);
void admin_handle_admin_logout(fio_http_s *h);
void admin_handle_admin_game_tag(fio_http_s *h, database_t *db);
void admin_handle_admin_game_tag_delete(fio_http_s *h, database_t *db);

#ifdef ADMIN_IMPL
#undef ADMIN_IMPL

#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define ADMIN_COOKIE_NAME     "eg_admin_sid"
#define ADMIN_COOKIE_NAME_LEN (sizeof(ADMIN_COOKIE_NAME) - 1)
#define ADMIN_SESSION_TTL     (60 * 60 * 8) /* 8 hours */

/* -------------------------------------------------------------------------- */
/* Internal Helpers (Built on facil.io 0.8 primitives)                        */
/* -------------------------------------------------------------------------- */

static fio_str_info_s admin___get_secret(void) {
    const char *pw = getenv("ADMIN_PASSWORD");
    if (!pw || !pw[0]) return (fio_str_info_s){0};
    return (fio_str_info_s){ .buf = (char *)pw, .len = strlen(pw) };
}

static void admin___redirect(fio_http_s *h, const char *location, size_t len) {
    fio_http_status_set(h, 303); /* 303 See Other ensures POST -> GET */
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("location", 8),
                                 FIO_STR_INFO2((char *)location, len));
    fio_http_write(h, .buf = "", .len = 0, .copy = 0);
}

static void admin___send_html(fio_http_s *h, int status, const char *html, size_t len) {
    fio_http_status_set(h, status);
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("content-type", 12),
                                 FIO_STR_INFO2("text/html; charset=utf-8", 24));
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("cache-control", 13),
                                 FIO_STR_INFO2("no-store", 8));
    fio_http_write(h, .buf = html, .len = len, .copy = 1);
}

static bool admin___parse_positive_i64(const char *buf, size_t len, sqlite3_int64 *out) {
    if (!buf || len == 0 || len >= 24) return false;
    char tmp[24];
    memcpy(tmp, buf, len);
    tmp[len] = '\0';

    char *endptr = NULL;
    errno = 0;
    long long val = strtoll(tmp, &endptr, 10);
    if (errno != 0 || endptr != tmp + len || val <= 0) return false;

    if (out) *out = (sqlite3_int64)val;
    return true;
}

/* HTML-escapes `src` into `dst` so user-supplied values/errors render safely */
static void admin___html_escape(char *dst, size_t dst_cap, const char *src) {
    if (!dst || dst_cap == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    size_t j = 0;
    for (size_t i = 0; src[i] != '\0'; i++) {
        const char *rep = NULL;
        switch (src[i]) {
            case '&':  rep = "&amp;";  break;
            case '<':  rep = "&lt;";   break;
            case '>':  rep = "&gt;";   break;
            case '"':  rep = "&quot;"; break;
            case '\'': rep = "&#39;";  break;
            default: break;
        }
        if (rep) {
            size_t rlen = strlen(rep);
            if (j + rlen >= dst_cap) break;
            memcpy(dst + j, rep, rlen);
            j += rlen;
        } else {
            if (j + 1 >= dst_cap) break;
            dst[j++] = src[i];
        }
    }
    dst[j] = '\0';
}

/* Computes 64-char hex HMAC-SHA256(secret, "admin:<exp_unix>") into `out_hex` */
static void admin___sign_expiry(fio_str_info_s secret, int64_t exp, char out_hex[65]) {
    char msg[64];
    int msg_len = snprintf(msg, sizeof(msg), "admin:%lld", (long long)exp);

    fio_u256 mac = fio_sha256_hmac(secret.buf, secret.len, msg, (size_t)msg_len);

    for (size_t i = 0; i < 4; i++) {
        char word_hex[20] = {0};
        fio_str_info_s w = FIO_STR_INFO3(word_hex, 0, sizeof(word_hex));
        fio_string_write_hex(&w, NULL, mac.u64[i]);
        size_t pad = (w.len < 16) ? (16 - w.len) : 0;
        memset(out_hex + (i * 16), '0', pad);
        memcpy(out_hex + (i * 16) + pad, w.buf, w.len);
    }
    out_hex[64] = '\0';
}

/* Extracts `ADMIN_COOKIE_NAME` value from the HTTP `Cookie` request header */
static fio_buf_info_s admin___get_session_cookie(fio_http_s *h) {
    fio_str_info_s hdr = fio_http_request_header(h, FIO_STR_INFO2("cookie", 6), 0);
    if (!hdr.buf || !hdr.len) return (fio_buf_info_s){0};

    const char *p = hdr.buf;
    const char *end = hdr.buf + hdr.len;

    while (p < end) {
        while (p < end && (*p == ' ' || *p == '\t' || *p == ';')) p++;
        if (p >= end) break;

        const char *semi = memchr(p, ';', (size_t)(end - p));
        const char *pair_end = semi ? semi : end;
        const char *eq = memchr(p, '=', (size_t)(pair_end - p));

        if (eq) {
            size_t name_len = (size_t)(eq - p);
            if (name_len == ADMIN_COOKIE_NAME_LEN &&
                memcmp(p, ADMIN_COOKIE_NAME, ADMIN_COOKIE_NAME_LEN) == 0) {
                const char *val = eq + 1;
                size_t val_len = (size_t)(pair_end - val);
                while (val_len && (val[val_len - 1] == ' ' || val[val_len - 1] == '\t')) {
                    val_len--;
                }
                return FIO_BUF_INFO2((char *)val, val_len);
            }
        }
        p = pair_end + 1;
    }
    return (fio_buf_info_s){0};
}

static void admin___set_session_cookie(fio_http_s *h, fio_str_info_s secret) {
    int64_t exp = (int64_t)time(NULL) + ADMIN_SESSION_TTL;
    char sig_hex[65];
    admin___sign_expiry(secret, exp, sig_hex);

    char token[128];
    int token_len = snprintf(token, sizeof(token), "%lld.%s", (long long)exp, sig_hex);

    fio_http_cookie_set(h,
                        .name = FIO_STR_INFO2(ADMIN_COOKIE_NAME, ADMIN_COOKIE_NAME_LEN),
                        .value = FIO_STR_INFO2(token, (size_t)token_len),
                        .path = FIO_STR_INFO2("/admin", 6),
                        .max_age = ADMIN_SESSION_TTL,
                        .http_only = 1,
                        .secure = 0,
                        .same_site = FIO_HTTP_COOKIE_SAME_SITE_LAX);
}

static void admin___clear_session_cookie(fio_http_s *h) {
    fio_http_cookie_set(h,
                        .name = FIO_STR_INFO2(ADMIN_COOKIE_NAME, ADMIN_COOKIE_NAME_LEN),
                        .value = FIO_STR_INFO2("", 0),
                        .path = FIO_STR_INFO2("/admin", 6),
                        .max_age = -1,
                        .http_only = 1,
                        .secure = 0,
                        .same_site = FIO_HTTP_COOKIE_SAME_SITE_LAX);
}

static bool admin___is_authenticated(fio_http_s *h) {
    fio_str_info_s secret = admin___get_secret();
    if (!secret.len) return false;

    fio_buf_info_s cookie = admin___get_session_cookie(h);
    if (!cookie.buf || cookie.len < 66) return false;

    const char *dot = memchr(cookie.buf, '.', cookie.len);
    if (!dot) return false;

    size_t exp_len = (size_t)(dot - cookie.buf);
    size_t sig_len = cookie.len - exp_len - 1;
    if (exp_len == 0 || exp_len >= 24 || sig_len != 64) return false;

    char exp_buf[24];
    memcpy(exp_buf, cookie.buf, exp_len);
    exp_buf[exp_len] = '\0';

    char *endptr = NULL;
    errno = 0;
    long long exp = strtoll(exp_buf, &endptr, 10);
    if (errno != 0 || endptr != exp_buf + exp_len) return false;
    if ((int64_t)time(NULL) >= exp) return false;

    char expected_hex[65];
    admin___sign_expiry(secret, (int64_t)exp, expected_hex);

    return fio_ct_is_eq(dot + 1, expected_hex, 64);
}

/* -------------------------------------------------------------------------- */
/* Database Helpers                                                           */
/* -------------------------------------------------------------------------- */

static bool admin___fetch_text_col(database_t *db,
                                   enum database_query q,
                                   sqlite3_int64 row_id,
                                   char *out_buf,
                                   size_t out_cap) {
    if (!out_buf || out_cap == 0) return false;
    out_buf[0] = '\0';

    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, row_id);

    bool found = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        found = true;
        if (sqlite3_column_type(stmt, 0) != SQLITE_NULL) {
            const char *txt = (const char *)sqlite3_column_text(stmt, 0);
            if (txt) snprintf(out_buf, out_cap, "%s", txt);
        }
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return found;
}

static bool admin___fetch_int_col_as_str(database_t *db,
                                         enum database_query q,
                                         sqlite3_int64 row_id,
                                         char *out_buf,
                                         size_t out_cap) {
    if (!out_buf || out_cap == 0) return false;
    out_buf[0] = '\0';

    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, row_id);

    bool found = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        found = true;
        if (sqlite3_column_type(stmt, 0) == SQLITE_INTEGER) {
            sqlite3_int64 val = sqlite3_column_int64(stmt, 0);
            snprintf(out_buf, out_cap, "%lld", (long long)val);
        }
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return found;
}

/* Fetches game icon BLOB and base64-encodes it into a heap string (`FIO_MEM_FREE`). */
static fio_str_info_s admin___load_game_icon_b64(database_t *db, sqlite3_int64 game_id) {
    fio_str_info_s out = {0};
    if (!db || game_id <= 0) return out;

    pthread_mutex_lock(&db->lock);
    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_GET_GAME_ICON];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);

    if (sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_type(stmt, 0) == SQLITE_BLOB) {
        const void *blob = sqlite3_column_blob(stmt, 0);
        const int bytes = sqlite3_column_bytes(stmt, 0);
        if (blob && bytes > 0) {
            fio_string_write_base64enc(&out, FIO_STRING_REALLOC, (const uint8_t *)blob, (size_t)bytes, 0);
        }
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    pthread_mutex_unlock(&db->lock);
    return out;
}

/* Loads all editable fields for `game_id`. Caller must NOT hold `db->lock`. */
static bool admin___load_game_fields(database_t *db,
                                     sqlite3_int64 game_id,
                                     char *name_buf, size_t name_cap,
                                     char *desc_buf, size_t desc_cap,
                                     char *time_buf, size_t time_cap,
                                     char *dl_buf,   size_t dl_cap) {
    if (!db || game_id <= 0) return false;

    pthread_mutex_lock(&db->lock);
    bool exists = admin___fetch_text_col(db, DATABASE_QUERY_GET_GAME_NAME, game_id, name_buf, name_cap);
    if (exists) {
        admin___fetch_text_col(db, DATABASE_QUERY_GET_GAME_DESCRIPTION, game_id, desc_buf, desc_cap);
        admin___fetch_int_col_as_str(db, DATABASE_QUERY_GET_GAME_TIME, game_id, time_buf, time_cap);
        admin___fetch_text_col(db, DATABASE_QUERY_GET_GAME_DOWNLOAD, game_id, dl_buf, dl_cap);
    }
    pthread_mutex_unlock(&db->lock);
    return exists;
}

/* Loads editable fields for `tag_id`. Caller must NOT hold `db->lock`. */
static bool admin___load_tag_fields(database_t *db,
                                    sqlite3_int64 tag_id,
                                    char *name_buf,
                                    size_t name_cap) {
    if (!db || tag_id <= 0) return false;

    pthread_mutex_lock(&db->lock);
    bool exists = admin___fetch_text_col(db, DATABASE_QUERY_GET_TAG_NAME, tag_id, name_buf, name_cap);
    pthread_mutex_unlock(&db->lock);
    return exists;
}

/* Builds `<option>` elements for all rows (`id` + `name`) from `list_q` and `name_q` */
static void admin___build_options_html(database_t *db,
                                       enum database_query list_q,
                                       enum database_query name_q,
                                       sqlite3_int64 selected_id,
                                       char *out_html,
                                       size_t out_cap) {
    if (!out_html || out_cap == 0) return;
    out_html[0] = '\0';
    if (!db) return;

    sqlite3_int64 *ids = NULL;
    size_t count = 0;
    size_t cap = 0;

    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *list_stmt = db->queries[list_q];
    sqlite3_reset(list_stmt);
    while (sqlite3_step(list_stmt) == SQLITE_ROW) {
        if (count == cap) {
            size_t new_cap = cap ? cap * 2 : 32;
            sqlite3_int64 *tmp = realloc(ids, new_cap * sizeof(*ids));
            if (!tmp) break;
            ids = tmp;
            cap = new_cap;
        }
        ids[count++] = sqlite3_column_int64(list_stmt, 0);
    }
    sqlite3_reset(list_stmt);

    size_t pos = 0;
    for (size_t i = 0; i < count; i++) {
        char raw_name[256] = {0};
        char esc_name[512] = {0};
        if (!admin___fetch_text_col(db, name_q, ids[i], raw_name, sizeof(raw_name))) {
            continue;
        }
        admin___html_escape(esc_name, sizeof(esc_name), raw_name);

        int written = snprintf(
            out_html + pos,
            out_cap - pos,
            "<option value=\"%lld\"%s>#%lld — %s</option>",
            (long long)ids[i],
            (ids[i] == selected_id) ? " selected" : "",
            (long long)ids[i],
            esc_name);

        if (written < 0 || (size_t)written >= out_cap - pos) {
            out_html[pos] = '\0';
            break;
        }
        pos += (size_t)written;
    }

    pthread_mutex_unlock(&db->lock);
    free(ids);
}

static int admin___exec_update_text(database_t *db,
                                    enum database_query q,
                                    sqlite3_int64 row_id,
                                    const char *val,
                                    bool empty_as_null) {
    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (empty_as_null && (!val || !val[0])) {
        sqlite3_bind_null(stmt, 1);
    } else {
        sqlite3_bind_text(stmt, 1, val ? val : "", -1, SQLITE_TRANSIENT);
    }
    sqlite3_bind_int64(stmt, 2, row_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return (rc == SQLITE_DONE) ? 0 : -1;
}

static int admin___exec_update_int64(database_t *db,
                                     enum database_query q,
                                     sqlite3_int64 row_id,
                                     int64_t val_or_neg) {
    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (val_or_neg >= 0) {
        sqlite3_bind_int64(stmt, 1, (sqlite3_int64)val_or_neg);
    } else {
        sqlite3_bind_null(stmt, 1);
    }
    sqlite3_bind_int64(stmt, 2, row_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return (rc == SQLITE_DONE) ? 0 : -1;
}

static int admin___exec_update_blob(database_t *db,
                                    enum database_query q,
                                    sqlite3_int64 row_id,
                                    const uint8_t *data,
                                    size_t len) {
    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (data && len > 0) {
        sqlite3_bind_blob(stmt, 1, data, (int)len, SQLITE_TRANSIENT);
    } else {
        sqlite3_bind_null(stmt, 1);
    }
    sqlite3_bind_int64(stmt, 2, row_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return (rc == SQLITE_DONE) ? 0 : -1;
}

static void admin___format_db_error(database_t *db,
                                    const char *entity_label,
                                    const char *unique_fields_desc,
                                    char *err_buf,
                                    size_t err_buf_len) {
    if (!err_buf || err_buf_len == 0) return;
    const int ext = sqlite3_extended_errcode(db->handle);
    if (ext == SQLITE_CONSTRAINT_UNIQUE || ext == SQLITE_CONSTRAINT_PRIMARYKEY) {
        snprintf(err_buf, err_buf_len,
                 "Unique constraint failed: another %s already uses that %s (%s).",
                 entity_label, unique_fields_desc, sqlite3_errmsg(db->handle));
    } else if (ext == SQLITE_CONSTRAINT_NOTNULL) {
        snprintf(err_buf, err_buf_len,
                 "Missing required field (%s).",
                 sqlite3_errmsg(db->handle));
    } else {
        snprintf(err_buf, err_buf_len,
                 "Database error: %s",
                 sqlite3_errmsg(db->handle));
    }
}

/* Atomically updates name, description, icon (if provided/cleared), time, and download */
static int admin___update_game(database_t *db,
                               sqlite3_int64 game_id,
                               const char *name,
                               const char *description,
                               const uint8_t *icon_data,
                               size_t icon_len,
                               bool clear_icon,
                               int64_t time_seconds,
                               const char *download,
                               char *err_buf,
                               size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || game_id <= 0 || !name || !name[0] || !download || !download[0]) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Valid ID, Name, and Download URL are required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    if (sqlite3_exec(db->handle, "BEGIN IMMEDIATE;", NULL, NULL, NULL) != SQLITE_OK) {
        admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
        pthread_mutex_unlock(&db->lock);
        return -1;
    }

    if (admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_NAME, game_id, name, false) != 0 ||
        admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_DESCRIPTION, game_id, description, true) != 0 ||
        admin___exec_update_int64(db, DATABASE_QUERY_UPDATE_GAME_TIME, game_id, time_seconds) != 0 ||
        admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_DOWNLOAD, game_id, download, false) != 0) {
        admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
        sqlite3_exec(db->handle, "ROLLBACK;", NULL, NULL, NULL);
        goto done;
    }

    if (sqlite3_changes(db->handle) == 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Game ID %lld does not exist.", (long long)game_id);
        }
        sqlite3_exec(db->handle, "ROLLBACK;", NULL, NULL, NULL);
        goto done;
    }

    if (clear_icon) {
        if (admin___exec_update_blob(db, DATABASE_QUERY_UPDATE_GAME_ICON, game_id, NULL, 0) != 0) {
            admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
            sqlite3_exec(db->handle, "ROLLBACK;", NULL, NULL, NULL);
            goto done;
        }
    } else if (icon_data && icon_len > 0) {
        if (admin___exec_update_blob(db, DATABASE_QUERY_UPDATE_GAME_ICON, game_id, icon_data, icon_len) != 0) {
            admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
            sqlite3_exec(db->handle, "ROLLBACK;", NULL, NULL, NULL);
            goto done;
        }
    }

    if (sqlite3_exec(db->handle, "COMMIT;", NULL, NULL, NULL) != SQLITE_OK) {
        admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
        sqlite3_exec(db->handle, "ROLLBACK;", NULL, NULL, NULL);
        goto done;
    }

    result = 0;

done:
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Deletes `game_id` using DATABASE_QUERY_DELETE_GAME */
static int admin___delete_game(database_t *db,
                               sqlite3_int64 game_id,
                               char *err_buf,
                               size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || game_id <= 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Invalid game ID.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_DELETE_GAME];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (rc != SQLITE_DONE) {
        admin___format_db_error(db, "game", "name or download URL", err_buf, err_buf_len);
        goto done;
    }

    if (sqlite3_changes(db->handle) == 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Game ID %lld does not exist.", (long long)game_id);
        }
        goto done;
    }

    result = 0;

done:
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Creates a tag using DATABASE_QUERY_CREATE_TAG */
static int admin___create_tag(database_t *db,
                              const char *name,
                              sqlite3_int64 *out_id,
                              char *err_buf,
                              size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || !name || !name[0]) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Tag Name is required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_CREATE_TAG];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_text(stmt, 1, name, -1, SQLITE_TRANSIENT);

    int rc = sqlite3_step(stmt);
    if (rc == SQLITE_ROW) {
        if (out_id) *out_id = sqlite3_column_int64(stmt, 0);
        result = 0;
    } else {
        admin___format_db_error(db, "tag", "name", err_buf, err_buf_len);
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Updates `tag_id` using DATABASE_QUERY_UPDATE_TAG_NAME */
static int admin___update_tag(database_t *db,
                              sqlite3_int64 tag_id,
                              const char *name,
                              char *err_buf,
                              size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || tag_id <= 0 || !name || !name[0]) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Valid Tag ID and Name are required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    if (admin___exec_update_text(db, DATABASE_QUERY_UPDATE_TAG_NAME, tag_id, name, false) != 0) {
        admin___format_db_error(db, "tag", "name", err_buf, err_buf_len);
        goto done;
    }

    if (sqlite3_changes(db->handle) == 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Tag ID %lld does not exist.", (long long)tag_id);
        }
        goto done;
    }

    result = 0;

done:
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Deletes `tag_id` using DATABASE_QUERY_DELETE_TAG */
static int admin___delete_tag(database_t *db,
                              sqlite3_int64 tag_id,
                              char *err_buf,
                              size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || tag_id <= 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Invalid tag ID.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_DELETE_TAG];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, tag_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (rc != SQLITE_DONE) {
        admin___format_db_error(db, "tag", "name", err_buf, err_buf_len);
        goto done;
    }

    if (sqlite3_changes(db->handle) == 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Tag ID %lld does not exist.", (long long)tag_id);
        }
        goto done;
    }

    result = 0;

done:
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Creates a game-tag association using DATABASE_QUERY_CREATE_GAME_TAG */
static int admin___create_game_tag(database_t *db,
                                   sqlite3_int64 game_id,
                                   sqlite3_int64 tag_id,
                                   char *err_buf,
                                   size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || game_id <= 0 || tag_id <= 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Both a valid Game and Tag are required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_CREATE_GAME_TAG];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);
    sqlite3_bind_int64(stmt, 2, tag_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (rc == SQLITE_DONE) {
        result = 0;
    } else {
        const int ext = sqlite3_extended_errcode(db->handle);
        if (ext == SQLITE_CONSTRAINT_PRIMARYKEY || ext == SQLITE_CONSTRAINT_UNIQUE) {
            snprintf(err_buf, err_buf_len,
                     "Game #%lld is already associated with Tag #%lld.",
                     (long long)game_id, (long long)tag_id);
        } else if (ext == SQLITE_CONSTRAINT_FOREIGNKEY) {
            snprintf(err_buf, err_buf_len,
                     "Selected Game or Tag no longer exists.");
        } else {
            admin___format_db_error(db, "association", "game and tag pair", err_buf, err_buf_len);
        }
    }

    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Deletes a game-tag association using DATABASE_QUERY_DELETE_GAME_TAG */
static int admin___delete_game_tag(database_t *db,
                                   sqlite3_int64 game_id,
                                   sqlite3_int64 tag_id,
                                   char *err_buf,
                                   size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || game_id <= 0 || tag_id <= 0) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Valid Game ID and Tag ID are required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_DELETE_GAME_TAG];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);
    sqlite3_bind_int64(stmt, 2, tag_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (rc != SQLITE_DONE) {
        admin___format_db_error(db, "association", "game and tag pair", err_buf, err_buf_len);
        goto done;
    }

    if (sqlite3_changes(db->handle) == 0) {
        snprintf(err_buf, err_buf_len,
                 "Association between Game #%lld and Tag #%lld does not exist.",
                 (long long)game_id, (long long)tag_id);
        goto done;
    }

    result = 0;

done:
    pthread_mutex_unlock(&db->lock);
    return result;
}

/* Builds HTML rows/items for all existing game-tag pairs */
static void admin___build_game_tag_list_html(database_t *db, char *out_html, size_t out_cap) {
    if (!out_html || out_cap == 0) return;
    out_html[0] = '\0';
    if (!db) return;

    pthread_mutex_lock(&db->lock);
    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_GET_GAME_TAGS];
    sqlite3_reset(stmt);

    size_t pos = 0;
    size_t row_count = 0;

    while (sqlite3_step(stmt) == SQLITE_ROW) {
        sqlite3_int64 gid = sqlite3_column_int64(stmt, 0);
        const char *gname = (const char *)sqlite3_column_text(stmt, 1);
        sqlite3_int64 tid = sqlite3_column_int64(stmt, 2);
        const char *tname = (const char *)sqlite3_column_text(stmt, 3);

        char esc_gname[512] = {0};
        char esc_tname[512] = {0};
        admin___html_escape(esc_gname, sizeof(esc_gname), gname ? gname : "");
        admin___html_escape(esc_tname, sizeof(esc_tname), tname ? tname : "");

        int written = snprintf(
            out_html + pos,
            out_cap - pos,
            "<tr>"
            "<td>#%lld — %s</td>"
            "<td>#%lld — %s</td>"
            "<td>"
            "<form method=\"POST\" action=\"/admin/game-tag/delete\" style=\"margin:0;\">"
            "<input type=\"hidden\" name=\"game_id\" value=\"%lld\">"
            "<input type=\"hidden\" name=\"tag_id\" value=\"%lld\">"
            "<button class=\"danger\" type=\"submit\" "
            "onclick=\"return confirm('Remove tag #%lld from game #%lld?');\">Delete</button>"
            "</form>"
            "</td>"
            "</tr>",
            (long long)gid, esc_gname,
            (long long)tid, esc_tname,
            (long long)gid, (long long)tid,
            (long long)tid, (long long)gid);

        if (written < 0 || (size_t)written >= out_cap - pos) {
            out_html[pos] = '\0';
            break;
        }
        pos += (size_t)written;
        row_count++;
    }

    sqlite3_reset(stmt);
    pthread_mutex_unlock(&db->lock);

    if (row_count == 0) {
        snprintf(out_html, out_cap,
                 "<tr><td colspan=\"3\" class=\"hint\">No game-tag associations found.</td></tr>");
    }
}

/* Builds HTML rows for the FOSS scratch-pad tab */
static fio_str_info_s admin___build_foss_rows_html(const char *query) {
    fio_str_info_s out = {0};
    foss_game_t *games = NULL;
    int count = foss_finder_search(FOSS_DB_DEFAULT_PATH, query, 100, &games);

    if (count < 0) {
        const char *msg =
            "<tr><td colspan=\"5\" class=\"hint\">"
            "Scratch-pad database (<code>foss_games.db</code>) not found or unreadable. "
            "Run the scraper first.</td></tr>";
        fio_string_write(&out, FIO_STRING_REALLOC, msg, strlen(msg));
        return out;
    }

    if (count == 0) {
        const char *msg =
            "<tr><td colspan=\"5\" class=\"hint\">No matching FOSS games found.</td></tr>";
        fio_string_write(&out, FIO_STRING_REALLOC, msg, strlen(msg));
        return out;
    }

    for (int i = 0; i < count; i++) {
        char esc_pkg[512]  = {0};
        char esc_name[512] = {0};
        char esc_cats[512] = {0};
        char esc_sum[1024] = {0};
        char esc_src[1024] = {0};

        const char *link = (games[i].source_url && games[i].source_url[0])
            ? games[i].source_url
            : games[i].fdroid_url;

        admin___html_escape(esc_pkg,  sizeof(esc_pkg),  games[i].package_name);
        admin___html_escape(esc_name, sizeof(esc_name), games[i].name);
        admin___html_escape(esc_cats, sizeof(esc_cats), games[i].categories);
        admin___html_escape(esc_sum,  sizeof(esc_sum),  games[i].summary);
        admin___html_escape(esc_src,  sizeof(esc_src),  link);

        char row_buf[4096];
        int written = snprintf(
            row_buf, sizeof(row_buf),
            "<tr>"
            "<td><strong>%s</strong><br><small class=\"hint\">%s</small></td>"
            "<td>%s</td>"
            "<td>%s</td>"
            "<td><a href=\"%s\" target=\"_blank\" rel=\"noopener\">Repo / Link</a></td>"
            "<td><a class=\"btn-link primary\" href=\"/admin?foss_pick=%lld\">Use in Form</a></td>"
            "</tr>",
            esc_name,
            esc_pkg,
            esc_cats,
            esc_sum,
            esc_src,
            (long long)games[i].id);

        if (written > 0 && (size_t)written < sizeof(row_buf)) {
            fio_string_write(&out, FIO_STRING_REALLOC, row_buf, (size_t)written);
        }
    }

    foss_finder_free_games(games, (size_t)count);
    return out;
}

/* -------------------------------------------------------------------------- */
/* Template Loader & Renderer                                                 */
/* -------------------------------------------------------------------------- */

#ifndef ADMIN_WEB_DIR
#define ADMIN_WEB_DIR "./web"
#endif

typedef struct {
    const char *key;   /* e.g. "{{GAME_NAME}}" */
    size_t key_len;
    const char *val;
    size_t val_len;
} admin_tpl_var_t;

#define TPL_VAR(k, v) { (k), sizeof(k) - 1, (v) ? (v) : "", (v) ? strlen(v) : 0 }

/* Reads an entire file into a heap-allocated NUL-terminated buffer. Caller frees. */
static char *admin___read_file(const char *path, size_t *out_len) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;

    if (fseek(f, 0, SEEK_END) != 0) {
        fclose(f);
        return NULL;
    }
    long sz = ftell(f);
    if (sz < 0) {
        fclose(f);
        return NULL;
    }
    rewind(f);

    char *buf = malloc((size_t)sz + 1);
    if (!buf) {
        fclose(f);
        return NULL;
    }

    size_t nread = fread(buf, 1, (size_t)sz, f);
    fclose(f);
    buf[nread] = '\0';
    if (out_len) *out_len = nread;
    return buf;
}

static const void *admin___memmem(const void *haystack, size_t hlen,
                                  const void *needle, size_t nlen) {
    if (nlen == 0) return haystack;
    if (hlen < nlen) return NULL;
    const unsigned char *h = (const unsigned char *)haystack;
    const unsigned char *n = (const unsigned char *)needle;
    const size_t limit = hlen - nlen;
    for (size_t i = 0; i <= limit; i++) {
        if (h[i] == n[0] && memcmp(h + i, n, nlen) == 0) {
            return h + i;
        }
    }
    return NULL;
}

/* Renders `tpl` by substituting `vars[0..var_count-1]` into a dynamic `fio_str_info_s` */
static fio_str_info_s admin___render_template(const char *tpl,
                                              size_t tpl_len,
                                              const admin_tpl_var_t *vars,
                                              size_t var_count) {
    fio_str_info_s out = {0};
    const char *p = tpl;
    const char *end = tpl + tpl_len;

    while (p < end) {
        const char *open = admin___memmem(p, (size_t)(end - p), "{{", 2);
        if (!open) {
            fio_string_write(&out, FIO_STRING_REALLOC, p, (size_t)(end - p));
            break;
        }

        if (open > p) {
            fio_string_write(&out, FIO_STRING_REALLOC, p, (size_t)(open - p));
        }

        const char *close = admin___memmem(open + 2, (size_t)(end - (open + 2)), "}}", 2);
        if (!close) {
            fio_string_write(&out, FIO_STRING_REALLOC, open, (size_t)(end - open));
            break;
        }

        size_t token_len = (size_t)((close + 2) - open);
        bool matched = false;
        for (size_t i = 0; i < var_count; i++) {
            if (vars[i].key_len == token_len &&
                memcmp(open, vars[i].key, token_len) == 0) {
                if (vars[i].val_len > 0) {
                    fio_string_write(&out, FIO_STRING_REALLOC, vars[i].val, vars[i].val_len);
                }
                matched = true;
                break;
            }
        }

        if (!matched) {
            fio_string_write(&out, FIO_STRING_REALLOC, open, token_len);
        }
        p = close + 2;
    }

    return out;
}

static void admin___send_template_file(fio_http_s *h,
                                       int status,
                                       const char *filepath,
                                       const admin_tpl_var_t *vars,
                                       size_t var_count) {
    size_t tpl_len = 0;
    char *tpl = admin___read_file(filepath, &tpl_len);
    if (!tpl) {
        fprintf(stderr, "Failed to read template: %s\n", filepath);
        fio_http_send_error_response(h, 500);
        return;
    }

    fio_str_info_s rendered = admin___render_template(tpl, tpl_len, vars, var_count);
    free(tpl);

    if (!rendered.buf) {
        fio_http_send_error_response(h, 500);
        return;
    }

    admin___send_html(h, status, rendered.buf, rendered.len);
    FIO_MEM_FREE(rendered.buf, rendered.len + 1);
}

void admin_handle_admin_css(fio_http_s *h) {
    size_t css_len = 0;
    char *css = admin___read_file(ADMIN_WEB_DIR "/admin.css", &css_len);
    if (!css) {
        fio_http_send_error_response(h, 404);
        return;
    }

    fio_http_status_set(h, 200);
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("content-type", 12),
                                 FIO_STR_INFO2("text/css; charset=utf-8", 23));
    fio_http_response_header_set(h,
                                 FIO_STR_INFO2("cache-control", 13),
                                 FIO_STR_INFO2("public, max-age=300", 19));
    fio_http_write(h, .buf = css, .len = css_len, .copy = 1);
    free(css);
}

/* -------------------------------------------------------------------------- */
/* HTML Views                                                                 */
/* -------------------------------------------------------------------------- */

typedef struct {
    const char *warning;
    const char *success;
    const char *id_str;
    const char *name;
    const char *description;
    const char *time_str;
    const char *download;
    const char *icon_b64;

    const char *tag_warning;
    const char *tag_success;
    const char *tag_id_str;
    const char *tag_name;

    const char *gt_warning;
    const char *gt_success;
    const char *gt_game_id_str;
    const char *gt_tag_id_str;

    const char *foss_query;
    bool open_foss_tab;
} admin_dashboard_view_t;

static void admin___render_login(fio_http_s *h, int status, const char *error_msg) {
    const admin_tpl_var_t vars[] = {
        TPL_VAR("{{ERROR_BLOCK}}", error_msg),
    };
    admin___send_template_file(h, status, ADMIN_WEB_DIR "/admin_login.html",
                               vars, sizeof(vars) / sizeof(vars[0]));
}

static void admin___format_banner(char *dst, size_t dst_cap, const char *esc_warn, const char *esc_ok) {
    if (!dst || dst_cap == 0) return;
    dst[0] = '\0';
    if (esc_warn && esc_warn[0]) {
        snprintf(dst, dst_cap,
                 "<div class=\"alert warn\" role=\"alert\"><strong>Warning:</strong> %s</div>",
                 esc_warn);
    } else if (esc_ok && esc_ok[0]) {
        snprintf(dst, dst_cap,
                 "<div class=\"alert ok\" role=\"status\">%s</div>",
                 esc_ok);
    }
}

static void admin___render_dashboard(fio_http_s *h,
                                     database_t *db,
                                     int status,
                                     const admin_dashboard_view_t *v) {
    char esc_warn[512]     = {0};
    char esc_ok[256]       = {0};
    char esc_id[32]        = {0};
    char esc_name[512]     = {0};
    char esc_desc[2048]    = {0};
    char esc_time[64]      = {0};
    char esc_dl[1024]      = {0};

    char esc_tag_warn[512] = {0};
    char esc_tag_ok[256]   = {0};
    char esc_tag_id[32]    = {0};
    char esc_tag_name[512] = {0};

    char esc_gt_warn[512]  = {0};
    char esc_gt_ok[256]    = {0};

    char esc_foss_q[256]   = {0};

    sqlite3_int64 selected_game_id    = 0;
    sqlite3_int64 selected_tag_id     = 0;
    sqlite3_int64 selected_gt_game_id = 0;
    sqlite3_int64 selected_gt_tag_id  = 0;

    if (v) {
        admin___html_escape(esc_warn, sizeof(esc_warn), v->warning);
        admin___html_escape(esc_ok,   sizeof(esc_ok),   v->success);
        admin___html_escape(esc_id,   sizeof(esc_id),   v->id_str);
        admin___html_escape(esc_name, sizeof(esc_name), v->name);
        admin___html_escape(esc_desc, sizeof(esc_desc), v->description);
        admin___html_escape(esc_time, sizeof(esc_time), v->time_str);
        admin___html_escape(esc_dl,   sizeof(esc_dl),   v->download);

        admin___html_escape(esc_tag_warn, sizeof(esc_tag_warn), v->tag_warning);
        admin___html_escape(esc_tag_ok,   sizeof(esc_tag_ok),   v->tag_success);
        admin___html_escape(esc_tag_id,   sizeof(esc_tag_id),   v->tag_id_str);
        admin___html_escape(esc_tag_name, sizeof(esc_tag_name), v->tag_name);

        admin___html_escape(esc_gt_warn,  sizeof(esc_gt_warn),  v->gt_warning);
        admin___html_escape(esc_gt_ok,    sizeof(esc_gt_ok),    v->gt_success);

        admin___html_escape(esc_foss_q,   sizeof(esc_foss_q),   v->foss_query);

        if (v->id_str && v->id_str[0]) {
            admin___parse_positive_i64(v->id_str, strlen(v->id_str), &selected_game_id);
        }
        if (v->tag_id_str && v->tag_id_str[0]) {
            admin___parse_positive_i64(v->tag_id_str, strlen(v->tag_id_str), &selected_tag_id);
        }
        if (v->gt_game_id_str && v->gt_game_id_str[0]) {
            admin___parse_positive_i64(v->gt_game_id_str, strlen(v->gt_game_id_str), &selected_gt_game_id);
        }
        if (v->gt_tag_id_str && v->gt_tag_id_str[0]) {
            admin___parse_positive_i64(v->gt_tag_id_str, strlen(v->gt_tag_id_str), &selected_gt_tag_id);
        }
    }

    /* Game section controls */
    const bool is_game_update = (esc_id[0] != '\0');
    const char *game_submit_label = is_game_update ? "Update Game" : "Create Game";
    const char *game_reset_link = is_game_update
        ? "<a class=\"btn-link\" href=\"/admin\">New Game</a>"
        : "";

    char game_delete_btn_html[256] = {0};
    if (is_game_update) {
        snprintf(game_delete_btn_html, sizeof(game_delete_btn_html),
                 "<button class=\"danger\" type=\"submit\" formaction=\"/admin/game/delete\" "
                 "formnovalidate onclick=\"return confirm('Delete game #%s?');\">"
                 "Delete Game</button>",
                 esc_id);
    }

    char game_banner_html[768] = {0};
    admin___format_banner(game_banner_html, sizeof(game_banner_html), esc_warn, esc_ok);

    char game_options_html[16384] = {0};
    admin___build_options_html(db, DATABASE_QUERY_GET_GAMES, DATABASE_QUERY_GET_GAME_NAME,
                               selected_game_id, game_options_html, sizeof(game_options_html));

    char game_dialog_inner[17408];
    if (game_options_html[0]) {
        snprintf(game_dialog_inner, sizeof(game_dialog_inner),
                 "<form method=\"GET\" action=\"/admin\" class=\"modal-form\">"
                 "<label for=\"db-game-select\">Choose a game (ID — Name)</label>"
                 "<select id=\"db-game-select\" name=\"edit\" size=\"8\" required>%s</select>"
                 "<div class=\"modal-actions\">"
                 "<button type=\"button\" onclick=\"document.getElementById('db-picker').close()\">Cancel</button>"
                 "<button class=\"primary\" type=\"submit\">Load Game</button>"
                 "</div></form>",
                 game_options_html);
    } else {
        snprintf(game_dialog_inner, sizeof(game_dialog_inner),
                 "<p class=\"hint\">No games found in the database.</p>"
                 "<div class=\"modal-actions\">"
                 "<button type=\"button\" onclick=\"document.getElementById('db-picker').close()\">Close</button>"
                 "</div>");
    }

    /* Tags section controls */
    const bool is_tag_update = (esc_tag_id[0] != '\0');
    const char *tag_submit_label = is_tag_update ? "Update Tag" : "Create Tag";
    const char *tag_reset_link = is_tag_update
        ? "<a class=\"btn-link\" href=\"/admin#tags-section\">New Tag</a>"
        : "";

    char tag_delete_btn_html[256] = {0};
    if (is_tag_update) {
        snprintf(tag_delete_btn_html, sizeof(tag_delete_btn_html),
                 "<button class=\"danger\" type=\"submit\" formaction=\"/admin/tag/delete\" "
                 "formnovalidate onclick=\"return confirm('Delete tag #%s?');\">"
                 "Delete Tag</button>",
                 esc_tag_id);
    }

    char tag_banner_html[768] = {0};
    admin___format_banner(tag_banner_html, sizeof(tag_banner_html), esc_tag_warn, esc_tag_ok);

    char tag_options_html[16384] = {0};
    admin___build_options_html(db, DATABASE_QUERY_GET_TAGS, DATABASE_QUERY_GET_TAG_NAME,
                               selected_tag_id, tag_options_html, sizeof(tag_options_html));

    char tag_dialog_inner[17408];
    if (tag_options_html[0]) {
        snprintf(tag_dialog_inner, sizeof(tag_dialog_inner),
                 "<form method=\"GET\" action=\"/admin#tags-section\" class=\"modal-form\">"
                 "<label for=\"db-tag-select\">Choose a tag (ID — Name)</label>"
                 "<select id=\"db-tag-select\" name=\"edit_tag\" size=\"8\" required>%s</select>"
                 "<div class=\"modal-actions\">"
                 "<button type=\"button\" onclick=\"document.getElementById('tag-picker').close()\">Cancel</button>"
                 "<button class=\"primary\" type=\"submit\">Load Tag</button>"
                 "</div></form>",
                 tag_options_html);
    } else {
        snprintf(tag_dialog_inner, sizeof(tag_dialog_inner),
                 "<p class=\"hint\">No tags found in the database.</p>"
                 "<div class=\"modal-actions\">"
                 "<button type=\"button\" onclick=\"document.getElementById('tag-picker').close()\">Close</button>"
                 "</div>");
    }

    /* Game-Tag associations section controls */
    char gt_banner_html[768] = {0};
    admin___format_banner(gt_banner_html, sizeof(gt_banner_html), esc_gt_warn, esc_gt_ok);

    char gt_game_options_html[16384] = {0};
    admin___build_options_html(db, DATABASE_QUERY_GET_GAMES, DATABASE_QUERY_GET_GAME_NAME,
                               selected_gt_game_id, gt_game_options_html, sizeof(gt_game_options_html));

    char gt_tag_options_html[16384] = {0};
    admin___build_options_html(db, DATABASE_QUERY_GET_TAGS, DATABASE_QUERY_GET_TAG_NAME,
                               selected_gt_tag_id, gt_tag_options_html, sizeof(gt_tag_options_html));

    char gt_rows_html[32768] = {0};
    admin___build_game_tag_list_html(db, gt_rows_html, sizeof(gt_rows_html));

    /* FOSS scratch-pad tab controls */
    fio_str_info_s foss_rows = admin___build_foss_rows_html(v ? v->foss_query : NULL);
    const char *active_tab = (v && v->open_foss_tab) ? "foss" : "main";
    const char *icon_b64_val = (v && v->icon_b64) ? v->icon_b64 : "";

    const admin_tpl_var_t vars[] = {
        TPL_VAR("{{GAME_RESET_LINK}}",   game_reset_link),
        TPL_VAR("{{GAME_BANNER}}",       game_banner_html),
        TPL_VAR("{{GAME_ID}}",           esc_id),
        TPL_VAR("{{GAME_NAME}}",         esc_name),
        TPL_VAR("{{GAME_TIME}}",         esc_time),
        TPL_VAR("{{GAME_DOWNLOAD}}",     esc_dl),
        TPL_VAR("{{GAME_DESCRIPTION}}",  esc_desc),
        TPL_VAR("{{GAME_ICON_B64}}",     icon_b64_val),
        TPL_VAR("{{GAME_DELETE_BTN}}",   game_delete_btn_html),
        TPL_VAR("{{GAME_SUBMIT_LABEL}}", game_submit_label),

        TPL_VAR("{{TAG_RESET_LINK}}",    tag_reset_link),
        TPL_VAR("{{TAG_BANNER}}",        tag_banner_html),
        TPL_VAR("{{TAG_ID}}",            esc_tag_id),
        TPL_VAR("{{TAG_NAME}}",          esc_tag_name),
        TPL_VAR("{{TAG_DELETE_BTN}}",    tag_delete_btn_html),
        TPL_VAR("{{TAG_SUBMIT_LABEL}}",  tag_submit_label),

        TPL_VAR("{{GT_BANNER}}",         gt_banner_html),
        TPL_VAR("{{GT_GAME_OPTIONS}}",   gt_game_options_html),
        TPL_VAR("{{GT_TAG_OPTIONS}}",    gt_tag_options_html),
        TPL_VAR("{{GT_ROWS}}",           gt_rows_html),

        TPL_VAR("{{GAME_DIALOG_INNER}}", game_dialog_inner),
        TPL_VAR("{{TAG_DIALOG_INNER}}",  tag_dialog_inner),

        TPL_VAR("{{FOSS_QUERY}}",        esc_foss_q),
        TPL_VAR("{{FOSS_ROWS}}",         foss_rows.buf ? foss_rows.buf : ""),
        TPL_VAR("{{ACTIVE_TAB}}",        active_tab),
    };

    admin___send_template_file(h, status, ADMIN_WEB_DIR "/admin_dashboard.html",
                               vars, sizeof(vars) / sizeof(vars[0]));

    if (foss_rows.buf) {
        FIO_MEM_FREE(foss_rows.buf, foss_rows.capa);
    }
}

/* -------------------------------------------------------------------------- */
/* Route Handlers                                                             */
/* -------------------------------------------------------------------------- */

void admin_handle_admin(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    char ok_msg[128]       = {0};
    char warn_msg[128]     = {0};
    char id_buf[24]        = {0};
    char name_buf[256]     = {0};
    char desc_buf[1024]    = {0};
    char time_buf[32]      = {0};
    char dl_buf[512]       = {0};

    char tag_ok_msg[128]   = {0};
    char tag_warn_msg[128] = {0};
    char tag_id_buf[24]    = {0};
    char tag_name_buf[256] = {0};

    char gt_ok_msg[160]    = {0};

    char foss_q_buf[256]   = {0};

    admin_dashboard_view_t view = {0};
    sqlite3_int64 edit_id      = 0;
    sqlite3_int64 edit_tag_id  = 0;
    sqlite3_int64 foss_pick_id = 0;

    fio_str_info_s qs = fio_http_query(h);
    if (qs.buf && qs.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(qs.buf, qs.len), q) {
            if (q.name.len == 7 && memcmp(q.name.buf, "created", 7) == 0 && q.value.len > 0) {
                sqlite3_int64 created_id = 0;
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &created_id)) {
                    snprintf(ok_msg, sizeof(ok_msg), "Game created successfully (ID: %lld).", (long long)created_id);
                    view.success = ok_msg;
                }
            } else if (q.name.len == 7 && memcmp(q.name.buf, "updated", 7) == 0 && q.value.len > 0) {
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &edit_id)) {
                    snprintf(ok_msg, sizeof(ok_msg), "Game updated successfully (ID: %lld).", (long long)edit_id);
                    view.success = ok_msg;
                }
            } else if (q.name.len == 7 && memcmp(q.name.buf, "deleted", 7) == 0 && q.value.len > 0) {
                sqlite3_int64 del_id = 0;
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &del_id)) {
                    snprintf(ok_msg, sizeof(ok_msg), "Game deleted successfully (ID: %lld).", (long long)del_id);
                    view.success = ok_msg;
                }
            } else if (q.name.len == 4 && memcmp(q.name.buf, "edit", 4) == 0 && q.value.len > 0) {
                admin___parse_positive_i64(q.value.buf, q.value.len, &edit_id);
            } else if (q.name.len == 11 && memcmp(q.name.buf, "tag_created", 11) == 0 && q.value.len > 0) {
                sqlite3_int64 created_id = 0;
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &created_id)) {
                    snprintf(tag_ok_msg, sizeof(tag_ok_msg), "Tag created successfully (ID: %lld).", (long long)created_id);
                    view.tag_success = tag_ok_msg;
                }
            } else if (q.name.len == 11 && memcmp(q.name.buf, "tag_updated", 11) == 0 && q.value.len > 0) {
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &edit_tag_id)) {
                    snprintf(tag_ok_msg, sizeof(tag_ok_msg), "Tag updated successfully (ID: %lld).", (long long)edit_tag_id);
                    view.tag_success = tag_ok_msg;
                }
            } else if (q.name.len == 11 && memcmp(q.name.buf, "tag_deleted", 11) == 0 && q.value.len > 0) {
                sqlite3_int64 del_id = 0;
                if (admin___parse_positive_i64(q.value.buf, q.value.len, &del_id)) {
                    snprintf(tag_ok_msg, sizeof(tag_ok_msg), "Tag deleted successfully (ID: %lld).", (long long)del_id);
                    view.tag_success = tag_ok_msg;
                }
            } else if (q.name.len == 8 && memcmp(q.name.buf, "edit_tag", 8) == 0 && q.value.len > 0) {
                admin___parse_positive_i64(q.value.buf, q.value.len, &edit_tag_id);
            } else if (q.name.len == 10 && memcmp(q.name.buf, "gt_created", 10) == 0 && q.value.len > 0) {
                snprintf(gt_ok_msg, sizeof(gt_ok_msg), "Game-Tag association created.");
                view.gt_success = gt_ok_msg;
            } else if (q.name.len == 10 && memcmp(q.name.buf, "gt_deleted", 10) == 0 && q.value.len > 0) {
                snprintf(gt_ok_msg, sizeof(gt_ok_msg), "Game-Tag association deleted.");
                view.gt_success = gt_ok_msg;
            } else if (q.name.len == 6 && memcmp(q.name.buf, "foss_q", 6) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(foss_q_buf, 0, sizeof(foss_q_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                foss_q_buf[dst.len] = '\0';
                view.foss_query = foss_q_buf;
                view.open_foss_tab = true;
            } else if (q.name.len == 9 && memcmp(q.name.buf, "foss_pick", 9) == 0 && q.value.len > 0) {
                admin___parse_positive_i64(q.value.buf, q.value.len, &foss_pick_id);
            }
        }
    }

    fio_str_info_s loaded_icon_b64 = {0};
    if (edit_id > 0) {
        if (admin___load_game_fields(db, edit_id,
                                     name_buf, sizeof(name_buf),
                                     desc_buf, sizeof(desc_buf),
                                     time_buf, sizeof(time_buf),
                                     dl_buf,   sizeof(dl_buf))) {
            snprintf(id_buf, sizeof(id_buf), "%lld", (long long)edit_id);
            view.id_str      = id_buf;
            view.name        = name_buf;
            view.description = desc_buf;
            view.time_str    = time_buf;
            view.download    = dl_buf;

            loaded_icon_b64  = admin___load_game_icon_b64(db, edit_id);
            view.icon_b64    = loaded_icon_b64.buf;
        } else {
            snprintf(warn_msg, sizeof(warn_msg), "Game ID %lld was not found in the database.", (long long)edit_id);
            view.warning = warn_msg;
        }
    }

    foss_game_t picked_foss = {0};
    bool has_picked_foss = false;

    if (foss_pick_id > 0 && edit_id == 0) {
        if (foss_finder_get_by_id(FOSS_DB_DEFAULT_PATH, foss_pick_id, &picked_foss)) {
            has_picked_foss    = true;
            view.open_foss_tab = false;
            view.name          = picked_foss.name;
            view.description   = picked_foss.description;
            view.download      = (picked_foss.source_url && picked_foss.source_url[0])
                ? picked_foss.source_url
                : picked_foss.fdroid_url;
            snprintf(ok_msg, sizeof(ok_msg),
                     "Loaded \"%s\" from FOSS scratch-pad. Review and click Create Game.",
                     picked_foss.name ? picked_foss.name : "");
            view.success = ok_msg;
        } else {
            snprintf(warn_msg, sizeof(warn_msg),
                     "FOSS scratch-pad entry #%lld was not found.", (long long)foss_pick_id);
            view.warning = warn_msg;
        }
    }

    if (edit_tag_id > 0) {
        if (admin___load_tag_fields(db, edit_tag_id, tag_name_buf, sizeof(tag_name_buf))) {
            snprintf(tag_id_buf, sizeof(tag_id_buf), "%lld", (long long)edit_tag_id);
            view.tag_id_str = tag_id_buf;
            view.tag_name   = tag_name_buf;
        } else {
            snprintf(tag_warn_msg, sizeof(tag_warn_msg), "Tag ID %lld was not found in the database.", (long long)edit_tag_id);
            view.tag_warning = tag_warn_msg;
        }
    }

    admin___render_dashboard(h, db, 200, &view);

    if (loaded_icon_b64.buf) {
        FIO_MEM_FREE(loaded_icon_b64.buf, loaded_icon_b64.capa);
    }
    if (has_picked_foss) {
        foss_finder_free_game(&picked_foss);
    }
}

void admin_handle_admin_game(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char id_buf[24]     = {0};
    char name_buf[256]  = {0};
    char desc_buf[1024] = {0};
    char time_buf[32]   = {0};
    char dl_buf[512]    = {0};
    fio_str_info_s icon_b64_str = {0};
    bool clear_icon = false;

    /* Allow up to 512 KB for base64-encoded 512x512 JPEG + form fields */
    fio_str_info_s body = fio_http_body_read(h, 524288);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 2 && memcmp(q.name.buf, "id", 2) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(id_buf, 0, sizeof(id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                id_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "name", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(name_buf, 0, sizeof(name_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                name_buf[dst.len] = '\0';
            } else if (q.name.len == 11 && memcmp(q.name.buf, "description", 11) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(desc_buf, 0, sizeof(desc_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                desc_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "time", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(time_buf, 0, sizeof(time_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                time_buf[dst.len] = '\0';
            } else if (q.name.len == 8 && memcmp(q.name.buf, "download", 8) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(dl_buf, 0, sizeof(dl_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                dl_buf[dst.len] = '\0';
            } else if (q.name.len == 8 && memcmp(q.name.buf, "icon_b64", 8) == 0 && q.value.len > 0) {
                fio_string_write_url_dec(&icon_b64_str, FIO_STRING_REALLOC, q.value.buf, q.value.len);
            } else if (q.name.len == 10 && memcmp(q.name.buf, "clear_icon", 10) == 0 && q.value.len > 0) {
                clear_icon = true;
            }
        }
    }

    /* Decode base64 into raw JPEG bytes */
    fio_str_info_s icon_raw = {0};
    if (!clear_icon && icon_b64_str.buf && icon_b64_str.len > 0) {
        fio_string_write_base64dec(&icon_raw, FIO_STRING_REALLOC, icon_b64_str.buf, icon_b64_str.len);
        /* Verify JPEG SOI magic bytes (0xFF 0xD8) */
        if (icon_raw.len < 4 ||
            (uint8_t)icon_raw.buf[0] != 0xFF ||
            (uint8_t)icon_raw.buf[1] != 0xD8) {
            if (icon_raw.buf) FIO_MEM_FREE(icon_raw.buf, icon_raw.capa);
            icon_raw = (fio_str_info_s){0};
        }
    }

    admin_dashboard_view_t view = {
        .id_str      = id_buf,
        .name        = name_buf,
        .description = desc_buf,
        .time_str    = time_buf,
        .download    = dl_buf,
        .icon_b64    = clear_icon ? "" : icon_b64_str.buf,
    };

    /* Parse optional time (empty -> -1 -> SQL NULL) */
    int64_t time_seconds = -1;
    if (time_buf[0] != '\0') {
        char *endptr = NULL;
        errno = 0;
        long long parsed = strtoll(time_buf, &endptr, 10);
        if (errno != 0 || *endptr != '\0' || parsed < 0) {
            view.warning = "Time must be a non-negative integer (in seconds), or left blank.";
            admin___render_dashboard(h, db, 400, &view);
            goto cleanup;
        }
        time_seconds = (int64_t)parsed;
    }

    char err_msg[256] = {0};

    /* Update mode when `id` is present */
    if (id_buf[0] != '\0') {
        sqlite3_int64 target_id = 0;
        if (!admin___parse_positive_i64(id_buf, strlen(id_buf), &target_id)) {
            view.warning = "Invalid game ID.";
            admin___render_dashboard(h, db, 400, &view);
            goto cleanup;
        }

        if (admin___update_game(db, target_id, name_buf, desc_buf,
                                (const uint8_t *)icon_raw.buf, icon_raw.len, clear_icon,
                                time_seconds, dl_buf, err_msg, sizeof(err_msg)) != 0) {
            view.warning = err_msg[0] ? err_msg : "Failed to update game.";
            admin___render_dashboard(h, db, 400, &view);
            goto cleanup;
        }

        char loc[64];
        int loc_len = snprintf(loc, sizeof(loc), "/admin?updated=%lld", (long long)target_id);
        admin___redirect(h, loc, (size_t)loc_len);
        goto cleanup;
    }

    /* Create mode when `id` is empty */
    sqlite3_int64 new_id = 0;
    if (database_create_game(db, name_buf, desc_buf,
                             (const uint8_t *)icon_raw.buf, icon_raw.len,
                             time_seconds, dl_buf, &new_id, err_msg, sizeof(err_msg)) != 0) {
        view.warning = err_msg[0] ? err_msg : "Failed to create game.";
        admin___render_dashboard(h, db, 400, &view);
        goto cleanup;
    }

    char loc[64];
    int loc_len = snprintf(loc, sizeof(loc), "/admin?created=%lld", (long long)new_id);
    admin___redirect(h, loc, (size_t)loc_len);

cleanup:
    if (icon_b64_str.buf) FIO_MEM_FREE(icon_b64_str.buf, icon_b64_str.capa);
    if (icon_raw.buf) FIO_MEM_FREE(icon_raw.buf, icon_raw.capa);
}

void admin_handle_admin_game_delete(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char id_buf[24]     = {0};
    char name_buf[256]  = {0};
    char desc_buf[1024] = {0};
    char time_buf[32]   = {0};
    char dl_buf[512]    = {0};

    fio_str_info_s body = fio_http_body_read(h, 524288);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 2 && memcmp(q.name.buf, "id", 2) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(id_buf, 0, sizeof(id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                id_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "name", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(name_buf, 0, sizeof(name_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                name_buf[dst.len] = '\0';
            } else if (q.name.len == 11 && memcmp(q.name.buf, "description", 11) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(desc_buf, 0, sizeof(desc_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                desc_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "time", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(time_buf, 0, sizeof(time_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                time_buf[dst.len] = '\0';
            } else if (q.name.len == 8 && memcmp(q.name.buf, "download", 8) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(dl_buf, 0, sizeof(dl_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                dl_buf[dst.len] = '\0';
            }
        }
    }

    admin_dashboard_view_t view = {
        .id_str      = id_buf,
        .name        = name_buf,
        .description = desc_buf,
        .time_str    = time_buf,
        .download    = dl_buf,
    };

    sqlite3_int64 target_id = 0;
    if (!admin___parse_positive_i64(id_buf, strlen(id_buf), &target_id)) {
        view.warning = "Invalid game ID.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char err_msg[256] = {0};
    if (admin___delete_game(db, target_id, err_msg, sizeof(err_msg)) != 0) {
        view.warning = err_msg[0] ? err_msg : "Failed to delete game.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char loc[64];
    int loc_len = snprintf(loc, sizeof(loc), "/admin?deleted=%lld", (long long)target_id);
    admin___redirect(h, loc, (size_t)loc_len);
}

void admin_handle_admin_tag(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char id_buf[24]    = {0};
    char name_buf[256] = {0};

    fio_str_info_s body = fio_http_body_read(h, 4096);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 2 && memcmp(q.name.buf, "id", 2) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(id_buf, 0, sizeof(id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                id_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "name", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(name_buf, 0, sizeof(name_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                name_buf[dst.len] = '\0';
            }
        }
    }

    admin_dashboard_view_t view = {
        .tag_id_str = id_buf,
        .tag_name   = name_buf,
    };

    char err_msg[256] = {0};

    /* Update mode when `id` is present */
    if (id_buf[0] != '\0') {
        sqlite3_int64 target_id = 0;
        if (!admin___parse_positive_i64(id_buf, strlen(id_buf), &target_id)) {
            view.tag_warning = "Invalid tag ID.";
            admin___render_dashboard(h, db, 400, &view);
            return;
        }

        if (admin___update_tag(db, target_id, name_buf, err_msg, sizeof(err_msg)) != 0) {
            view.tag_warning = err_msg[0] ? err_msg : "Failed to update tag.";
            admin___render_dashboard(h, db, 400, &view);
            return;
        }

        char loc[80];
        int loc_len = snprintf(loc, sizeof(loc), "/admin?tag_updated=%lld#tags-section", (long long)target_id);
        admin___redirect(h, loc, (size_t)loc_len);
        return;
    }

    /* Create mode when `id` is empty */
    sqlite3_int64 new_id = 0;
    if (admin___create_tag(db, name_buf, &new_id, err_msg, sizeof(err_msg)) != 0) {
        view.tag_warning = err_msg[0] ? err_msg : "Failed to create tag.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char loc[80];
    int loc_len = snprintf(loc, sizeof(loc), "/admin?tag_created=%lld#tags-section", (long long)new_id);
    admin___redirect(h, loc, (size_t)loc_len);
}

void admin_handle_admin_tag_delete(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char id_buf[24]    = {0};
    char name_buf[256] = {0};

    fio_str_info_s body = fio_http_body_read(h, 4096);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 2 && memcmp(q.name.buf, "id", 2) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(id_buf, 0, sizeof(id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                id_buf[dst.len] = '\0';
            } else if (q.name.len == 4 && memcmp(q.name.buf, "name", 4) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(name_buf, 0, sizeof(name_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                name_buf[dst.len] = '\0';
            }
        }
    }

    admin_dashboard_view_t view = {
        .tag_id_str = id_buf,
        .tag_name   = name_buf,
    };

    sqlite3_int64 target_id = 0;
    if (!admin___parse_positive_i64(id_buf, strlen(id_buf), &target_id)) {
        view.tag_warning = "Invalid tag ID.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char err_msg[256] = {0};
    if (admin___delete_tag(db, target_id, err_msg, sizeof(err_msg)) != 0) {
        view.tag_warning = err_msg[0] ? err_msg : "Failed to delete tag.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char loc[80];
    int loc_len = snprintf(loc, sizeof(loc), "/admin?tag_deleted=%lld#tags-section", (long long)target_id);
    admin___redirect(h, loc, (size_t)loc_len);
}

void admin_handle_admin_game_tag(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char game_id_buf[24] = {0};
    char tag_id_buf[24]  = {0};

    fio_str_info_s body = fio_http_body_read(h, 4096);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 7 && memcmp(q.name.buf, "game_id", 7) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(game_id_buf, 0, sizeof(game_id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                game_id_buf[dst.len] = '\0';
            } else if (q.name.len == 6 && memcmp(q.name.buf, "tag_id", 6) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(tag_id_buf, 0, sizeof(tag_id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                tag_id_buf[dst.len] = '\0';
            }
        }
    }

    admin_dashboard_view_t view = {
        .gt_game_id_str = game_id_buf,
        .gt_tag_id_str  = tag_id_buf,
    };

    sqlite3_int64 game_id = 0;
    sqlite3_int64 tag_id  = 0;
    if (!admin___parse_positive_i64(game_id_buf, strlen(game_id_buf), &game_id) ||
        !admin___parse_positive_i64(tag_id_buf, strlen(tag_id_buf), &tag_id)) {
        view.gt_warning = "Please select both a valid Game and Tag.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char err_msg[256] = {0};
    if (admin___create_game_tag(db, game_id, tag_id, err_msg, sizeof(err_msg)) != 0) {
        view.gt_warning = err_msg[0] ? err_msg : "Failed to create association.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    const char loc[] = "/admin?gt_created=1#game-tags-section";
    admin___redirect(h, loc, sizeof(loc) - 1);
}

void admin_handle_admin_game_tag_delete(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    char game_id_buf[24] = {0};
    char tag_id_buf[24]  = {0};

    fio_str_info_s body = fio_http_body_read(h, 4096);
    if (body.buf && body.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
            if (q.name.len == 7 && memcmp(q.name.buf, "game_id", 7) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(game_id_buf, 0, sizeof(game_id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                game_id_buf[dst.len] = '\0';
            } else if (q.name.len == 6 && memcmp(q.name.buf, "tag_id", 6) == 0) {
                fio_str_info_s dst = FIO_STR_INFO3(tag_id_buf, 0, sizeof(tag_id_buf) - 1);
                fio_string_write_url_dec(&dst, NULL, q.value.buf, q.value.len);
                tag_id_buf[dst.len] = '\0';
            }
        }
    }

    admin_dashboard_view_t view = {0};

    sqlite3_int64 game_id = 0;
    sqlite3_int64 tag_id  = 0;
    if (!admin___parse_positive_i64(game_id_buf, strlen(game_id_buf), &game_id) ||
        !admin___parse_positive_i64(tag_id_buf, strlen(tag_id_buf), &tag_id)) {
        view.gt_warning = "Invalid Game ID or Tag ID.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char err_msg[256] = {0};
    if (admin___delete_game_tag(db, game_id, tag_id, err_msg, sizeof(err_msg)) != 0) {
        view.gt_warning = err_msg[0] ? err_msg : "Failed to delete association.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    const char loc[] = "/admin?gt_deleted=1#game-tags-section";
    admin___redirect(h, loc, sizeof(loc) - 1);
}

void admin_handle_admin_login(fio_http_s *h) {
    fio_str_info_s method = fio_http_method(h);

    /* GET /admin/login */
    if (method.len == 3 && memcmp(method.buf, "GET", 3) == 0) {
        if (admin___is_authenticated(h)) {
            admin___redirect(h, "/admin", 6);
            return;
        }
        admin___render_login(h, 200, NULL);
        return;
    }

    /* POST /admin/login */
    if (method.len == 4 && memcmp(method.buf, "POST", 4) == 0) {
        fio_str_info_s secret = admin___get_secret();
        if (!secret.len) {
            admin___render_login(h, 500,
                "<p class=\"err\">Server misconfigured: ADMIN_PASSWORD is not set.</p>");
            return;
        }

        fio_str_info_s body = fio_http_body_read(h, 4096);
        fio_buf_info_s raw_pw = {0};

        if (body.buf && body.len > 0) {
            FIO_URL_QUERY_EACH(FIO_BUF_INFO2(body.buf, body.len), q) {
                if (q.name.len == 8 && memcmp(q.name.buf, "password", 8) == 0) {
                    raw_pw = q.value;
                    break;
                }
            }
        }

        char decoded_buf[256];
        fio_str_info_s decoded = FIO_STR_INFO3(decoded_buf, 0, sizeof(decoded_buf));
        if (raw_pw.buf && raw_pw.len > 0 && raw_pw.len < sizeof(decoded_buf)) {
            fio_string_write_url_dec(&decoded, NULL, raw_pw.buf, raw_pw.len);
        }

        if (decoded.len == secret.len &&
            fio_ct_is_eq(decoded.buf, secret.buf, secret.len)) {
            fio_secure_zero(decoded_buf, sizeof(decoded_buf));
            admin___set_session_cookie(h, secret);
            admin___redirect(h, "/admin", 6);
            return;
        }

        fio_secure_zero(decoded_buf, sizeof(decoded_buf));
        admin___render_login(h, 401, "<p class=\"err\">Invalid password.</p>");
        return;
    }

    fio_http_send_error_response(h, 405);
}

void admin_handle_admin_logout(fio_http_s *h) {
    fio_str_info_s method = fio_http_method(h);
    if (method.len != 4 || memcmp(method.buf, "POST", 4) != 0) {
        fio_http_send_error_response(h, 405);
        return;
    }

    admin___clear_session_cookie(h);
    admin___redirect(h, "/admin/login", 12);
}

#endif // ADMIN_IMPL
#endif // ADMIN_H
