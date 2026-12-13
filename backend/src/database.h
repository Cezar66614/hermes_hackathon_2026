#ifndef DATABASE_H
#define DATABASE_H

#include <sqlite3.h>
#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>


enum database_query {
    DATABASE_QUERY_GET_GAMES_SHORT = 0,
    DATABASE_QUERY_GET_GAMES,
    DATABASE_QUERY_GET_GAMES_MID,
    DATABASE_QUERY_GET_GAMES_LONG,
    DATABASE_QUERY_GET_GAMES_DAILY,
    DATABASE_QUERY_GET_TAGS,
    DATABASE_QUERY_GET_GAME_NAME,
    DATABASE_QUERY_GET_GAME_ICON,
    DATABASE_QUERY_GET_GAME_DESCRIPTION,
    DATABASE_QUERY_GET_GAME_TIME,
    DATABASE_QUERY_GET_GAME_DOWNLOAD,
    DATABASE_QUERY_GET_TAG_NAME,
    DATABASE_QUERY_CREATE_GAME,
    DATABASE_QUERY_CREATE_TAG,
    DATABASE_QUERY_UPDATE_GAME_NAME,
    DATABASE_QUERY_UPDATE_GAME_DESCRIPTION,
    DATABASE_QUERY_UPDATE_GAME_ICON,
    DATABASE_QUERY_UPDATE_GAME_TIME,
    DATABASE_QUERY_UPDATE_GAME_DOWNLOAD,
    DATABASE_QUERY_UPDATE_TAG_NAME,
    DATABASE_QUERY_DELETE_GAME,
    DATABASE_QUERY_DELETE_TAG,
    DATABASE_QUERY_GET_GAME_TAGS,
    DATABASE_QUERY_CREATE_GAME_TAG,
    DATABASE_QUERY_DELETE_GAME_TAG,
    DATABASE_QUERY_COUNT
};

static const char *database_query_string[DATABASE_QUERY_COUNT] = {
    [DATABASE_QUERY_GET_GAMES] =
        "SELECT g.id "
        "FROM games g;",

    [DATABASE_QUERY_GET_GAMES_SHORT] =
        "SELECT g.id "
        "FROM games g "
        "JOIN game_tag gt ON g.id = gt.game_id "
        "JOIN tags t ON gt.tag_id = t.id "
        "WHERE t.name = 'short';",

    [DATABASE_QUERY_GET_GAMES_MID] =
        "SELECT g.id "
        "FROM games g "
        "JOIN game_tag gt ON g.id = gt.game_id "
        "JOIN tags t ON gt.tag_id = t.id "
        "WHERE t.name = 'mid';",

    [DATABASE_QUERY_GET_GAMES_LONG] =
        "SELECT g.id "
        "FROM games g "
        "JOIN game_tag gt ON g.id = gt.game_id "
        "JOIN tags t ON gt.tag_id = t.id "
        "WHERE t.name = 'long';",

    [DATABASE_QUERY_GET_GAMES_DAILY] =
        "SELECT g.id "
        "FROM games g "
        "JOIN game_tag gt ON g.id = gt.game_id "
        "JOIN tags t ON gt.tag_id = t.id "
        "WHERE t.name = 'daily';",

    [DATABASE_QUERY_GET_TAGS] =
        "SELECT t.id "
        "FROM tags t;",

    [DATABASE_QUERY_GET_GAME_NAME] =
        "SELECT name FROM games WHERE id = ?;",

    [DATABASE_QUERY_GET_GAME_ICON] =
        "SELECT icon FROM games WHERE id = ?;",

    [DATABASE_QUERY_GET_GAME_DESCRIPTION] =
        "SELECT description FROM games WHERE id = ?;",

    [DATABASE_QUERY_GET_GAME_TIME] =
        "SELECT time FROM games WHERE id = ?;",

    [DATABASE_QUERY_GET_GAME_DOWNLOAD] =
        "SELECT download FROM games WHERE id = ?;",

    [DATABASE_QUERY_GET_TAG_NAME] =
        "SELECT name FROM tags WHERE id = ?;",

    /* Bind order: 1=name (TEXT), 2=description (TEXT/NULL), 3=icon (BLOB/NULL), 4=time (INT/NULL), 5=download (TEXT) */
    [DATABASE_QUERY_CREATE_GAME] =
        "INSERT INTO games (name, description, icon, time, download) "
        "VALUES (?, ?, ?, ?, ?) "
        "RETURNING id;",

    /* Bind order: 1=name (TEXT) */
    [DATABASE_QUERY_CREATE_TAG] =
        "INSERT INTO tags (name) "
        "VALUES (?) "
        "RETURNING id;",

    /* Bind order: 1=new value, 2=game id (INT64) */
    [DATABASE_QUERY_UPDATE_GAME_NAME] =
        "UPDATE games SET name = ? WHERE id = ?;",

    [DATABASE_QUERY_UPDATE_GAME_DESCRIPTION] =
        "UPDATE games SET description = ? WHERE id = ?;",

    [DATABASE_QUERY_UPDATE_GAME_ICON] =
        "UPDATE games SET icon = ? WHERE id = ?;",

    [DATABASE_QUERY_UPDATE_GAME_TIME] =
        "UPDATE games SET time = ? WHERE id = ?;",

    [DATABASE_QUERY_UPDATE_GAME_DOWNLOAD] =
        "UPDATE games SET download = ? WHERE id = ?;",

    /* Bind order: 1=new name (TEXT), 2=tag id (INT64) */
    [DATABASE_QUERY_UPDATE_TAG_NAME] =
        "UPDATE tags SET name = ? WHERE id = ?;",

    /* Bind order: 1=game id (INT64) */
    [DATABASE_QUERY_DELETE_GAME] =
        "DELETE FROM games WHERE id = ?;",

    /* Bind order: 1=tag id (INT64) */
    [DATABASE_QUERY_DELETE_TAG] =
        "DELETE FROM tags WHERE id = ?;",

    [DATABASE_QUERY_GET_GAME_TAGS] =
        "SELECT gt.game_id, g.name, gt.tag_id, t.name "
        "FROM game_tag gt "
        "JOIN games g ON g.id = gt.game_id "
        "JOIN tags t ON t.id = gt.tag_id "
        "ORDER BY gt.game_id ASC, gt.tag_id ASC;",

    /* Bind order: 1=game_id (INT64), 2=tag_id (INT64) */
    [DATABASE_QUERY_CREATE_GAME_TAG] =
        "INSERT INTO game_tag (game_id, tag_id) "
        "VALUES (?, ?);",

    /* Bind order: 1=game_id (INT64), 2=tag_id (INT64) */
    [DATABASE_QUERY_DELETE_GAME_TAG] =
        "DELETE FROM game_tag WHERE game_id = ? AND tag_id = ?;",
};

typedef struct {
    sqlite3 *handle;
    sqlite3_stmt *queries[DATABASE_QUERY_COUNT];
    pthread_mutex_t lock;
} database_t;

int database_init(database_t *db, const char *db_path);
int database_free(database_t *db);

int database_create_game(database_t *db,
                         const char *name,
                         const char *description, /* NULL or empty -> SQL NULL */
                         const uint8_t *icon_data, /* NULL or 0 len -> SQL NULL */
                         size_t icon_len,
                         int64_t time_seconds,    /* < 0 -> SQL NULL */
                         const char *download,
                         sqlite3_int64 *out_id,
                         char *err_buf,
                         size_t err_buf_len);


#ifdef DATABASE_IMPL
#undef DATABASE_IMPL

int database___create_tables(const database_t *db) {
    const char *sql =
        "CREATE TABLE IF NOT EXISTS games ("
        "    id INTEGER PRIMARY KEY,"
        "    name TEXT NOT NULL UNIQUE COLLATE NOCASE,"
        "    description TEXT,"
        "    icon BLOB,"
        "    time INTEGER,"
        "    download TEXT NOT NULL UNIQUE"
        ");"
        "CREATE TABLE IF NOT EXISTS tags ("
        "    id INTEGER PRIMARY KEY,"
        "    name TEXT NOT NULL UNIQUE COLLATE NOCASE"
        ");"
        "CREATE TABLE IF NOT EXISTS game_tag ("
        "    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,"
        "    tag_id INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,"
        "    PRIMARY KEY (game_id, tag_id)"
        ") WITHOUT ROWID;"
        "CREATE INDEX IF NOT EXISTS idx_game_tag_tag_id ON game_tag (tag_id);";

    char *err_msg = NULL;
    const int rc = sqlite3_exec(db->handle, sql, NULL, NULL, &err_msg);
    if (rc != SQLITE_OK) {
        fprintf(stderr, "Table creation failed: %s\n", err_msg);
        sqlite3_free(err_msg);
        return -1;
    }
    return 0;
}
int database___insert_default(const database_t *db) {
    const char *sql =
        "INSERT OR IGNORE INTO tags (name) "
        "VALUES ('short'), ('mid'), ('long'), ('daily');";

    char *err_msg = NULL;
    const int rc = sqlite3_exec(db->handle, sql, NULL, NULL, &err_msg);
    if (rc != SQLITE_OK) {
        fprintf(stderr, "Default tag insertion failed: %s\n", err_msg);
        sqlite3_free(err_msg);
        return -1;
    }
    return 0;
}
int database___prepare_statements(database_t *db) {
    for (size_t i = 0; i < DATABASE_QUERY_COUNT; i++) {
        if (!database_query_string[i]) continue; /* Skip unimplemented queries */

        const int rc = sqlite3_prepare_v2(
            db->handle,
            database_query_string[i],
            -1,
            &db->queries[i],
            NULL
        );
        if (rc != SQLITE_OK) {
            fprintf(stderr, "Failed to prepare query[%zu]: %s\n", i, sqlite3_errmsg(db->handle));
            return -1;
        }
    }
    return 0;
}

int database_init(database_t *db, const char *db_path) {
    memset(db, 0, sizeof(*db));
    pthread_mutex_init(&db->lock, NULL);

    const int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX;
    int rc = sqlite3_open_v2(db_path, &db->handle, flags, NULL);
    if (rc != SQLITE_OK) {
        fprintf(stderr, "Failed to open DB: %s\n", sqlite3_errmsg(db->handle));
        return -1;
    }

    char *err_msg = NULL;
    rc = sqlite3_exec(
        db->handle,
        "PRAGMA journal_mode = WAL;"
        "PRAGMA synchronous = NORMAL;"
        "PRAGMA foreign_keys = ON;",
        NULL, NULL, &err_msg
    );
    if (rc != SQLITE_OK) {
        fprintf(stderr, "Failed to configure pragmas: %s\n", err_msg);
        sqlite3_free(err_msg);
        return -1;
    }

    if (database___create_tables(db) != 0) return -1;
    if (database___insert_default(db) != 0) return -1;
    if (database___prepare_statements(db) != 0) return -1;

    return 0;
}
int database_free(database_t *db) {
    if (!db) return 1;

    pthread_mutex_lock(&db->lock);
    for (size_t i = 0; i < DATABASE_QUERY_COUNT; i++) {
        if (db->queries[i]) {
            sqlite3_finalize(db->queries[i]);
            db->queries[i] = NULL;
        }
    }

    if (db->handle) {
        sqlite3_close_v2(db->handle);
        db->handle = NULL;
    }
    pthread_mutex_unlock(&db->lock);
    pthread_mutex_destroy(&db->lock);

    return 0;
}

int database_create_game(database_t *db,
                         const char *name,
                         const char *description,
                         const uint8_t *icon_data,
                         size_t icon_len,
                         int64_t time_seconds,
                         const char *download,
                         sqlite3_int64 *out_id,
                         char *err_buf,
                         size_t err_buf_len) {
    if (err_buf && err_buf_len > 0) err_buf[0] = '\0';
    if (!db || !name || !name[0] || !download || !download[0]) {
        if (err_buf && err_buf_len > 0) {
            snprintf(err_buf, err_buf_len, "Name and Download URL are required.");
        }
        return -1;
    }

    int result = -1;
    pthread_mutex_lock(&db->lock);

    sqlite3_stmt *stmt = db->queries[DATABASE_QUERY_CREATE_GAME];
    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);

    /* Bind order: 1=name, 2=description, 3=icon (BLOB/NULL), 4=time, 5=download */
    sqlite3_bind_text(stmt, 1, name, -1, SQLITE_TRANSIENT);

    if (description && description[0]) {
        sqlite3_bind_text(stmt, 2, description, -1, SQLITE_TRANSIENT);
    } else {
        sqlite3_bind_null(stmt, 2);
    }

    if (icon_data && icon_len > 0) {
        sqlite3_bind_blob(stmt, 3, icon_data, (int)icon_len, SQLITE_TRANSIENT);
    } else {
        sqlite3_bind_null(stmt, 3);
    }

    if (time_seconds >= 0) {
        sqlite3_bind_int64(stmt, 4, (sqlite3_int64)time_seconds);
    } else {
        sqlite3_bind_null(stmt, 4);
    }

    sqlite3_bind_text(stmt, 5, download, -1, SQLITE_TRANSIENT);

    const int rc = sqlite3_step(stmt);
    if (rc == SQLITE_ROW) {
        if (out_id) *out_id = sqlite3_column_int64(stmt, 0);
        result = 0;
    } else {
        const int ext = sqlite3_extended_errcode(db->handle);
        if (err_buf && err_buf_len > 0) {
            if (ext == SQLITE_CONSTRAINT_UNIQUE || ext == SQLITE_CONSTRAINT_PRIMARYKEY) {
                snprintf(err_buf, err_buf_len,
                         "Unique constraint failed: a game with that name or download already exists (%s).",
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
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    pthread_mutex_unlock(&db->lock);
    return result;
}

#endif // DATABASE_IMPL
#endif // DATABASE_H
