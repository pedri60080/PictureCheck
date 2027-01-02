using Microsoft.EntityFrameworkCore;

namespace PictureCheck.Application.Data;

/// <summary>Het schema wordt bij de start aangemaakt als het er nog niet is. De tabellen van de Node-versie (v2)
/// zijn gelijk gebleven, zodat bestaande groepen, spelers en foto's gewoon doorlopen.</summary>
public static class Schema
{
    private static readonly string[] Statements =
    [
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, day TEXT NOT NULL, n INTEGER NOT NULL)",
        """
        CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_public INTEGER NOT NULL,
          host_id TEXT NOT NULL, picker_id TEXT NOT NULL, picker_since INTEGER NOT NULL,
          created INTEGER NOT NULL, active INTEGER NOT NULL, zone TEXT NOT NULL DEFAULT 'Europe/Amsterdam',
          game INTEGER NOT NULL DEFAULT 1, picker_open INTEGER NOT NULL DEFAULT 0, champion_id TEXT, champion_score INTEGER)
        """,
        """
        CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, name TEXT NOT NULL,
          token_hash TEXT NOT NULL, status TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0,
          push TEXT, joined INTEGER NOT NULL, wins INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0, UNIQUE (group_id, token_hash))
        """,
        """
        CREATE TABLE IF NOT EXISTS words (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word TEXT NOT NULL,
          chosen_by TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
          status TEXT NOT NULL, winner_id TEXT, points INTEGER, game INTEGER NOT NULL DEFAULT 1)
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS words_one_open ON words (group_id) WHERE status = 'open'",
        "CREATE INDEX IF NOT EXISTS words_group ON words (group_id, created)",
        """
        CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word_id TEXT NOT NULL,
          player_id TEXT NOT NULL, created INTEGER NOT NULL, review_at INTEGER, status TEXT NOT NULL)
        """,
        "CREATE UNIQUE INDEX IF NOT EXISTS photos_one_active ON photos (word_id, player_id) WHERE status IN ('pending', 'held')",
        "CREATE INDEX IF NOT EXISTS photos_word ON photos (word_id, created)",
        "CREATE TABLE IF NOT EXISTS votes (photo_id TEXT NOT NULL, player_id TEXT NOT NULL, up INTEGER NOT NULL, PRIMARY KEY (photo_id, player_id))",
        "CREATE TABLE IF NOT EXISTS reports (photo_id TEXT NOT NULL, player_id TEXT NOT NULL, PRIMARY KEY (photo_id, player_id))",
        """
        CREATE TABLE IF NOT EXISTS refusals (word_id TEXT NOT NULL, player_id TEXT NOT NULL,
          created INTEGER NOT NULL DEFAULT 0, withdrawn INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (word_id, player_id))
        """,
        "CREATE TABLE IF NOT EXISTS chooser_points (word_id TEXT PRIMARY KEY, points INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS verdicts (photo_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
        """
        CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word_id TEXT NOT NULL,
          player_id TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, deleted_by TEXT)
        """,
        "CREATE INDEX IF NOT EXISTS comments_word ON comments (word_id, created)",
        "CREATE TABLE IF NOT EXISTS code_requests (id TEXT PRIMARY KEY, email TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL, version TEXT)",
        "CREATE TABLE IF NOT EXISTS names (owner TEXT PRIMARY KEY, name TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS passwords (account_id TEXT PRIMARY KEY, hash TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, created INTEGER NOT NULL)",
        """
        CREATE TABLE IF NOT EXISTS codes (email TEXT NOT NULL, token_hash TEXT NOT NULL, code_hash TEXT NOT NULL,
          sent INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, token_hash))
        """,
        """
        CREATE TABLE IF NOT EXISTS outbox (player_id TEXT NOT NULL, tag TEXT NOT NULL, group_id TEXT NOT NULL, key TEXT NOT NULL,
          params TEXT NOT NULL, PRIMARY KEY (player_id, tag))
        """,
        // Hieraan herkent de Node-versie dat de stap naar de regels met Pinkies al is gedaan. Nodig om terug te kunnen.
        "INSERT OR IGNORE INTO meta (key, value) VALUES ('rules', 'pinkies')",
    ];

    public static async Task PrepareAsync(GameDb db, long now)
    {
        // Van voor v2.0.0: dan missen er kolommen. Die stap zit alleen in de Node-versie.
        int old = (await db.Database.SqlQuery<int>(
            $"SELECT COUNT(*) AS Value FROM pragma_table_info('groups') WHERE name = 'name' AND NOT EXISTS (SELECT 1 FROM pragma_table_info('groups') WHERE name = 'zone')").ToListAsync())[0];
        if (old > 0)
        {
            throw new InvalidOperationException("Deze database is van voor v2.0.0. Start eerst een keer met v2.3.0.");
        }

        await db.Database.ExecuteSqlRawAsync("PRAGMA journal_mode = WAL");
        await db.AtomicAsync(async () =>
        {
            foreach (string statement in Statements)
            {
                await db.Database.ExecuteSqlRawAsync(statement);
            }

            // Toegevoegd na v3.2.1; een bestaande tabel krijgt de kolom erbij.
            int known = (await db.Database.SqlQuery<int>(
                $"SELECT COUNT(*) AS Value FROM pragma_table_info('comments') WHERE name = 'deleted_by'").ToListAsync())[0];
            if (known == 0)
            {
                await db.Database.ExecuteSqlRawAsync("ALTER TABLE comments ADD COLUMN deleted_by TEXT");
            }

            // Toegevoegd na v3.2.4: de code in de uitnodigingslink, ook voor bestaande groepen.
            int invites = (await db.Database.SqlQuery<int>(
                $"SELECT COUNT(*) AS Value FROM pragma_table_info('groups') WHERE name = 'invite'").ToListAsync())[0];
            if (invites == 0)
            {
                await db.Database.ExecuteSqlRawAsync("ALTER TABLE groups ADD COLUMN invite TEXT");
                await db.Database.ExecuteSqlRawAsync("ALTER TABLE groups ADD COLUMN link_reset INTEGER NOT NULL DEFAULT 0");
                await db.Database.ExecuteSqlRawAsync("UPDATE groups SET invite = lower(hex(randomblob(8)))");
            }

            // Toegevoegd na v3.2.5. Van bestaande spelers is niet bekend wanneer ze keken, dus de dag begint nu.
            int seen = (await db.Database.SqlQuery<int>(
                $"SELECT COUNT(*) AS Value FROM pragma_table_info('players') WHERE name = 'seen'").ToListAsync())[0];
            if (seen == 0)
            {
                await db.Database.ExecuteSqlRawAsync("ALTER TABLE players ADD COLUMN seen INTEGER NOT NULL DEFAULT 0");
                await db.Database.ExecuteSqlAsync($"UPDATE players SET seen = {now}");
            }

            return true;
        });
    }
}
