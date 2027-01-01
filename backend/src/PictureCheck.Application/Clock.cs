namespace PictureCheck.Application;

public static class Clock
{
    /// <summary>Nu, in Unix-milliseconden.</summary>
    public static long Now(this TimeProvider time) => time.GetUtcNow().ToUnixTimeMilliseconds();
}
