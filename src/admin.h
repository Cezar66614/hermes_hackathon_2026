#ifndef ADMIN_H
#define ADMIN_H

void admin_handle_admin(fio_http_s *h, database_t *db);
void admin_handle_admin_game(fio_http_s *h, database_t *db);
void admin_handle_admin_game_delete(fio_http_s *h, database_t *db);
void admin_handle_admin_login(fio_http_s *h);
void admin_handle_admin_logout(fio_http_s *h);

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
                                   sqlite3_int64 game_id,
                                   char *out_buf,
                                   size_t out_cap) {
    if (!out_buf || out_cap == 0) return false;
    out_buf[0] = '\0';

    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);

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
                                         sqlite3_int64 game_id,
                                         char *out_buf,
                                         size_t out_cap) {
    if (!out_buf || out_cap == 0) return false;
    out_buf[0] = '\0';

    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    sqlite3_bind_int64(stmt, 1, game_id);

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

/* Builds `<option>` elements for all games (`id` + `name`) */
static void admin___build_game_options_html(database_t *db,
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

    sqlite3_stmt *list_stmt = db->queries[DATABASE_QUERY_GET_GAMES];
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
        if (!admin___fetch_text_col(db, DATABASE_QUERY_GET_GAME_NAME, ids[i], raw_name, sizeof(raw_name))) {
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
                                    sqlite3_int64 game_id,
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
    sqlite3_bind_int64(stmt, 2, game_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return (rc == SQLITE_DONE) ? 0 : -1;
}

static int admin___exec_update_int64(database_t *db,
                                     enum database_query q,
                                     sqlite3_int64 game_id,
                                     int64_t val_or_neg) {
    sqlite3_stmt *stmt = db->queries[q];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    if (val_or_neg >= 0) {
        sqlite3_bind_int64(stmt, 1, (sqlite3_int64)val_or_neg);
    } else {
        sqlite3_bind_null(stmt, 1);
    }
    sqlite3_bind_int64(stmt, 2, game_id);

    int rc = sqlite3_step(stmt);
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return (rc == SQLITE_DONE) ? 0 : -1;
}

static void admin___format_db_error(database_t *db, char *err_buf, size_t err_buf_len) {
    if (!err_buf || err_buf_len == 0) return;
    const int ext = sqlite3_extended_errcode(db->handle);
    if (ext == SQLITE_CONSTRAINT_UNIQUE || ext == SQLITE_CONSTRAINT_PRIMARYKEY) {
        snprintf(err_buf, err_buf_len,
                 "Unique constraint failed: another game already uses that name or download URL (%s).",
                 sqlite3_errmsg(db->handle));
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

/* Atomically updates name, description, time, and download using UPDATE queries */
static int admin___update_game(database_t *db,
                               sqlite3_int64 game_id,
                               const char *name,
                               const char *description,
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
        admin___format_db_error(db, err_buf, err_buf_len);
        pthread_mutex_unlock(&db->lock);
        return -1;
    }

    if (admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_NAME, game_id, name, false) != 0 ||
        admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_DESCRIPTION, game_id, description, true) != 0 ||
        admin___exec_update_int64(db, DATABASE_QUERY_UPDATE_GAME_TIME, game_id, time_seconds) != 0 ||
        admin___exec_update_text(db, DATABASE_QUERY_UPDATE_GAME_DOWNLOAD, game_id, download, false) != 0) {
        admin___format_db_error(db, err_buf, err_buf_len);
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

    if (sqlite3_exec(db->handle, "COMMIT;", NULL, NULL, NULL) != SQLITE_OK) {
        admin___format_db_error(db, err_buf, err_buf_len);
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
        admin___format_db_error(db, err_buf, err_buf_len);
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

/* -------------------------------------------------------------------------- */
/* HTML Views                                                                 */
/* -------------------------------------------------------------------------- */

typedef struct {
    const char *warning;     /* Error banner text (NULL if none) */
    const char *success;     /* Success banner text (NULL if none) */
    const char *id_str;      /* Empty when creating; numeric ID string when updating */
    const char *name;        /* Sticky input value */
    const char *description; /* Sticky input value */
    const char *time_str;    /* Sticky input value */
    const char *download;    /* Sticky input value */
} admin_dashboard_view_t;

static void admin___render_login(fio_http_s *h, int status, const char *error_msg) {
    char html[2048];
    const char *err_block = error_msg ? error_msg : "";
    int len = snprintf(
        html, sizeof(html),
        "<!DOCTYPE html>"
        "<html lang=\"en\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>Admin Login</title>"
        "<style>"
        "body{font-family:system-ui,sans-serif;max-width:380px;margin:10vh auto;padding:0 1rem;}"
        "form{display:flex;flex-direction:column;gap:.75rem;}"
        "input,button{padding:.6rem;font-size:1rem;}"
        ".err{color:#b00020;font-size:.9rem;}"
        "</style></head><body>"
        "<h1>Admin Login</h1>"
        "%s"
        "<form method=\"POST\" action=\"/admin/login\">"
        "<label for=\"pw\">Password</label>"
        "<input id=\"pw\" name=\"password\" type=\"password\" required autofocus>"
        "<button type=\"submit\">Sign in</button>"
        "</form></body></html>",
        err_block);
    admin___send_html(h, status, html, (size_t)len);
}

static void admin___render_dashboard(fio_http_s *h,
                                     database_t *db,
                                     int status,
                                     const admin_dashboard_view_t *v) {
    char esc_warn[512]  = {0};
    char esc_ok[256]    = {0};
    char esc_id[32]     = {0};
    char esc_name[512]  = {0};
    char esc_desc[2048] = {0};
    char esc_time[64]   = {0};
    char esc_dl[1024]   = {0};

    sqlite3_int64 selected_id = 0;

    if (v) {
        admin___html_escape(esc_warn, sizeof(esc_warn), v->warning);
        admin___html_escape(esc_ok,   sizeof(esc_ok),   v->success);
        admin___html_escape(esc_id,   sizeof(esc_id),   v->id_str);
        admin___html_escape(esc_name, sizeof(esc_name), v->name);
        admin___html_escape(esc_desc, sizeof(esc_desc), v->description);
        admin___html_escape(esc_time, sizeof(esc_time), v->time_str);
        admin___html_escape(esc_dl,   sizeof(esc_dl),   v->download);

        if (v->id_str && v->id_str[0]) {
            admin___parse_positive_i64(v->id_str, strlen(v->id_str), &selected_id);
        }
    }

    const bool is_update = (esc_id[0] != '\0');
    const char *submit_label = is_update ? "Update Game" : "Create Game";
    const char *reset_link = is_update
        ? "<a class=\"btn-link\" href=\"/admin\">New Game</a>"
        : "";

    char delete_btn_html[256] = {0};
    if (is_update) {
        snprintf(delete_btn_html, sizeof(delete_btn_html),
                 "<button class=\"danger\" type=\"submit\" formaction=\"/admin/game/delete\" "
                 "formnovalidate onclick=\"return confirm('Delete game #%s?');\">"
                 "Delete Game</button>",
                 esc_id);
    }

    char banner_html[768] = {0};
    if (esc_warn[0]) {
        snprintf(banner_html, sizeof(banner_html),
                 "<div class=\"alert warn\" role=\"alert\"><strong>Warning:</strong> %s</div>",
                 esc_warn);
    } else if (esc_ok[0]) {
        snprintf(banner_html, sizeof(banner_html),
                 "<div class=\"alert ok\" role=\"status\">%s</div>",
                 esc_ok);
    }

    char options_html[16384] = {0};
    admin___build_game_options_html(db, selected_id, options_html, sizeof(options_html));

    const char *dialog_body = options_html[0]
        ? "<form method=\"GET\" action=\"/admin\" class=\"modal-form\">"
          "<label for=\"db-game-select\">Choose a game (ID — Name)</label>"
          "<select id=\"db-game-select\" name=\"edit\" size=\"8\" required>"
          "%s"
          "</select>"
          "<div class=\"modal-actions\">"
          "<button type=\"button\" onclick=\"document.getElementById('db-picker').close()\">Cancel</button>"
          "<button class=\"primary\" type=\"submit\">Load Game</button>"
          "</div>"
          "</form>"
        : "<p class=\"hint\">No games found in the database.</p>"
          "<div class=\"modal-actions\">"
          "<button type=\"button\" onclick=\"document.getElementById('db-picker').close()\">Close</button>"
          "</div>";

    char dialog_inner[17408];
    if (options_html[0]) {
        snprintf(dialog_inner, sizeof(dialog_inner), dialog_body, options_html);
    } else {
        snprintf(dialog_inner, sizeof(dialog_inner), "%s", dialog_body);
    }

    char html[32768];
    int len = snprintf(
        html, sizeof(html),
        "<!DOCTYPE html>"
        "<html lang=\"en\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>Admin Dashboard</title>"
        "<style>"
        "body{font-family:system-ui,sans-serif;max-width:800px;margin:5vh auto;padding:0 1rem;color:#1a1a1a;}"
        "header{display:flex;justify-content:space-between;align-items:center;"
        "border-bottom:1px solid #ddd;padding-bottom:1rem;margin-bottom:2rem;}"
        "section{border:1px solid #ddd;border-radius:8px;padding:1.5rem;background:#fafafa;}"
        ".sec-head{display:flex;justify-content:space-between;align-items:center;gap:.75rem;margin-bottom:1rem;}"
        ".sec-head h2{margin:0;font-size:1.25rem;}"
        ".sec-tools{display:flex;gap:.5rem;align-items:center;}"
        ".grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem;}"
        ".field{display:flex;flex-direction:column;gap:.35rem;}"
        ".field.full{grid-column:1 / -1;}"
        "label{font-weight:600;font-size:.9rem;}"
        "label span.hint,.hint{font-weight:400;color:#666;font-size:.82rem;}"
        "input,textarea,select{padding:.55rem .65rem;font-size:.95rem;border:1px solid #ccc;border-radius:5px;font-family:inherit;}"
        "input[readonly]{background:#eaeaea;color:#555;cursor:not-allowed;}"
        "input:disabled{background:#eaeaea;color:#777;cursor:not-allowed;}"
        "button,.btn-link{padding:.55rem 1.1rem;font-size:.95rem;cursor:pointer;border-radius:5px;border:1px solid #ccc;background:#fff;text-decoration:none;color:inherit;display:inline-block;}"
        "button.primary{background:#111;color:#fff;border-color:#111;font-weight:600;}"
        "button.danger{background:#dc2626;color:#fff;border-color:#b91c1c;font-weight:600;}"
        "button.danger:hover{background:#b91c1c;}"
        ".actions{margin-top:1.25rem;display:flex;justify-content:space-between;align-items:center;}"
        ".alert{padding:.75rem 1rem;border-radius:6px;margin-bottom:1rem;font-size:.92rem;}"
        ".alert.warn{background:#fff4e5;border:1px solid #f59e0b;color:#7c2d12;}"
        ".alert.ok{background:#ecfdf5;border:1px solid #10b981;color:#065f46;}"
        "dialog{border:1px solid #ccc;border-radius:8px;padding:1.25rem;max-width:460px;width:90%%;box-shadow:0 10px 25px rgba(0,0,0,.15);}"
        "dialog::backdrop{background:rgba(0,0,0,.35);}"
        "dialog h3{margin-top:0;margin-bottom:.75rem;font-size:1.1rem;}"
        ".modal-form{display:flex;flex-direction:column;gap:.75rem;}"
        ".modal-actions{display:flex;justify-content:flex-end;gap:.5rem;margin-top:.5rem;}"
        "</style></head><body>"
        "<header><h1>Experience Garden Admin</h1>"
        "<form method=\"POST\" action=\"/admin/logout\">"
        "<button type=\"submit\">Log out</button>"
        "</form></header>"
        "<main>"
        "<section aria-labelledby=\"game-heading\">"
        "<div class=\"sec-head\">"
        "<h2 id=\"game-heading\">Game</h2>"
        "<div class=\"sec-tools\">"
        "%s"
        "<button type=\"button\" onclick=\"document.getElementById('db-picker').showModal()\">Select from database</button>"
        "</div>"
        "</div>"
        "%s"
        "<form method=\"POST\" action=\"/admin/game\">"
        "<input type=\"hidden\" name=\"id\" value=\"%s\">"
        "<div class=\"grid\">"
        "<div class=\"field\">"
        "<label for=\"g-id\">ID <span class=\"hint\">(read-only)</span></label>"
        "<input id=\"g-id\" type=\"text\" value=\"%s\" placeholder=\"(auto-assigned on create)\" readonly>"
        "</div>"
        "<div class=\"field\">"
        "<label for=\"g-name\">Name *</label>"
        "<input id=\"g-name\" name=\"name\" type=\"text\" value=\"%s\" required>"
        "</div>"
        "<div class=\"field\">"
        "<label for=\"g-time\">Time <span class=\"hint\">(seconds, optional)</span></label>"
        "<input id=\"g-time\" name=\"time\" type=\"number\" min=\"0\" step=\"1\" value=\"%s\" placeholder=\"e.g. 300\">"
        "</div>"
        "<div class=\"field\">"
        "<label for=\"g-dl\">Download URL *</label>"
        "<input id=\"g-dl\" name=\"download\" type=\"text\" value=\"%s\" required placeholder=\"https://...\">"
        "</div>"
        "<div class=\"field full\">"
        "<label for=\"g-desc\">Description <span class=\"hint\">(optional)</span></label>"
        "<textarea id=\"g-desc\" name=\"description\" rows=\"3\">%s</textarea>"
        "</div>"
        "<div class=\"field full\">"
        "<label for=\"g-img\">Image <span class=\"hint\">(disabled — defaults to NULL)</span></label>"
        "<input id=\"g-img\" type=\"file\" disabled>"
        "</div>"
        "</div>"
        "<div class=\"actions\">"
        "<div>%s</div>"
        "<button class=\"primary\" type=\"submit\">%s</button>"
        "</div>"
        "</form>"
        "</section>"
        "<dialog id=\"db-picker\" aria-labelledby=\"picker-title\">"
        "<h3 id=\"picker-title\">Select Game from Database</h3>"
        "%s"
        "</dialog>"
        "</main>"
        "</body></html>",
        reset_link,
        banner_html,
        esc_id,
        esc_id,
        esc_name,
        esc_time,
        esc_dl,
        esc_desc,
        delete_btn_html,
        submit_label,
        dialog_inner);

    if (len < 0 || (size_t)len >= sizeof(html)) {
        fio_http_send_error_response(h, 500);
        return;
    }
    admin___send_html(h, status, html, (size_t)len);
}

/* -------------------------------------------------------------------------- */
/* Route Handlers                                                             */
/* -------------------------------------------------------------------------- */

void admin_handle_admin(fio_http_s *h, database_t *db) {
    if (!admin___is_authenticated(h)) {
        admin___redirect(h, "/admin/login", 12);
        return;
    }

    char ok_msg[128]    = {0};
    char warn_msg[128]  = {0};
    char id_buf[24]     = {0};
    char name_buf[256]  = {0};
    char desc_buf[1024] = {0};
    char time_buf[32]   = {0};
    char dl_buf[512]    = {0};

    admin_dashboard_view_t view = {0};
    sqlite3_int64 edit_id = 0;

    fio_str_info_s qs = fio_http_query(h);
    if (qs.buf && qs.len > 0) {
        FIO_URL_QUERY_EACH(FIO_BUF_INFO2(qs.buf, qs.len), q) {
            if (q.name.len == 7 && memcmp(q.name.buf, "created", 7) == 0 && q.value.len > 0) {
                char created_id[24] = {0};
                size_t copy_len = q.value.len < sizeof(created_id) - 1 ? q.value.len : sizeof(created_id) - 1;
                memcpy(created_id, q.value.buf, copy_len);
                snprintf(ok_msg, sizeof(ok_msg), "Game created successfully (ID: %s).", created_id);
                view.success = ok_msg;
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
            }
        }
    }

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
        } else {
            snprintf(warn_msg, sizeof(warn_msg), "Game ID %lld was not found in the database.", (long long)edit_id);
            view.warning = warn_msg;
        }
    }

    admin___render_dashboard(h, db, 200, &view);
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

    fio_str_info_s body = fio_http_body_read(h, 8192);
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

    /* Parse optional time (empty -> -1 -> SQL NULL) */
    int64_t time_seconds = -1;
    if (time_buf[0] != '\0') {
        char *endptr = NULL;
        errno = 0;
        long long parsed = strtoll(time_buf, &endptr, 10);
        if (errno != 0 || *endptr != '\0' || parsed < 0) {
            view.warning = "Time must be a non-negative integer (in seconds), or left blank.";
            admin___render_dashboard(h, db, 400, &view);
            return;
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
            return;
        }

        if (admin___update_game(db, target_id, name_buf, desc_buf, time_seconds, dl_buf,
                                err_msg, sizeof(err_msg)) != 0) {
            view.warning = err_msg[0] ? err_msg : "Failed to update game.";
            admin___render_dashboard(h, db, 400, &view);
            return;
        }

        char loc[64];
        int loc_len = snprintf(loc, sizeof(loc), "/admin?updated=%lld", (long long)target_id);
        admin___redirect(h, loc, (size_t)loc_len);
        return;
    }

    /* Create mode when `id` is empty */
    sqlite3_int64 new_id = 0;
    if (database_create_game(db, name_buf, desc_buf, time_seconds, dl_buf,
                             &new_id, err_msg, sizeof(err_msg)) != 0) {
        view.warning = err_msg[0] ? err_msg : "Failed to create game.";
        admin___render_dashboard(h, db, 400, &view);
        return;
    }

    char loc[64];
    int loc_len = snprintf(loc, sizeof(loc), "/admin?created=%lld", (long long)new_id);
    admin___redirect(h, loc, (size_t)loc_len);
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

    fio_str_info_s body = fio_http_body_read(h, 8192);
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
