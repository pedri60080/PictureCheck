using Microsoft.EntityFrameworkCore;

namespace PictureCheck.Application.Data;

public static class Meta
{
    /// <summary>Een waarde die één keer wordt gemaakt en daarna bewaard blijft.</summary>
    public static async Task<string> MetaAsync(this GameDb db, string key, Func<string> make)
    {
        List<string> found = await Read();
        if (found.Count == 0)
        {
            string value = make();
            await db.Database.ExecuteSqlAsync($"INSERT OR IGNORE INTO meta (key, value) VALUES ({key}, {value})");
            found = await Read();
        }

        return found[0];

        Task<List<string>> Read() => db.Database.SqlQuery<string>($"SELECT value AS Value FROM meta WHERE key = {key}").ToListAsync();
    }
}
