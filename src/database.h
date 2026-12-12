#ifndef DATABASE_H
#define DATABASE_H

#include <sqlite3.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>


enum database_query {
    DATABASE_QUERY_GET_GAMES_SHORT = 0,
    DATABASE_QUERY_GET_GAMES,
    DATABASE_QUERY_GET_GAMES_MID,
    DATABASE_QUERY_GET_GAMES_LONG,
    DATABASE_QUERY_GET_GAMES_DAILY,
    DATABASE_QUERY_GET_GAME_NAME,
    DATABASE_QUERY_GET_GAME_ICON,
    DATABASE_QUERY_GET_GAME_DESCRIPTION,
    DATABASE_QUERY_GET_GAME_TIME,
    DATABASE_QUERY_GET_GAME_DOWNLOAD,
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
};

typedef struct {
    sqlite3 *handle;
    sqlite3_stmt *queries[DATABASE_QUERY_COUNT];
    pthread_mutex_t lock;
} database_t;

int database_init(database_t *db, const char *db_path);
int database_free(database_t *db);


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

#endif // DATABASE_IMPL
#endif // DATABASE_H
