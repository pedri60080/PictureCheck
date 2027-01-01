using System.Text.RegularExpressions;

namespace PictureCheck.Domain;

/// <summary>De speelklok: tussen 23:00 en 7:00 (tijd van de spelleider) staat alles stil. Momenten zijn Unix-milliseconden.</summary>
public static partial class PlayClock
{
    public const string DefaultZone = "Europe/Amsterdam";

    [GeneratedRegex(@"^[A-Za-z0-9_+\-]+(/[A-Za-z0-9_+\-]+){0,3}\z")]
    private static partial Regex ZoneName();

    /// <summary>Een tijdzone uit de browser, of null als hij niet bestaat.</summary>
    public static string? ValidZone(string? zone) =>
        !string.IsNullOrEmpty(zone) && zone.Length <= 64 && ZoneName().IsMatch(zone) && TimeZoneInfo.TryFindSystemTimeZoneById(zone, out _) ? zone : null;

    /// <summary>Is het nacht, en tot wanneer duurt die?</summary>
    public static long? NightUntil(long at, string zone)
    {
        (bool night, long until) = Phase(at, Find(zone));
        return night ? until : null;
    }

    /// <summary>Alle nachten tussen twee momenten, als [begin, einde].</summary>
    public static List<long[]> NightsBetween(long from, long to, string zone)
    {
        TimeZoneInfo info = Find(zone);
        List<long[]> nights = [];
        while (from < to)
        {
            (bool night, long until) = Phase(from, info);
            if (night)
            {
                nights.Add([from, until]);
            }

            from = until;
        }

        return nights;
    }

    /// <summary>Hoeveel speeltijd er tussen twee momenten zit. Meer dan enough hoeft niet geteld te worden.</summary>
    public static long PlayTime(long from, long to, string zone, long enough = long.MaxValue)
    {
        TimeZoneInfo info = Find(zone);
        long sum = 0;
        while (from < to && sum < enough)
        {
            (bool night, long until) = Phase(from, info);
            if (!night)
            {
                sum += Math.Min(until, to) - from;
            }

            from = until;
        }

        return sum;
    }

    /// <summary>Het moment waarop er zoveel speeltijd voorbij is.</summary>
    public static long AfterPlay(long from, long time, string zone)
    {
        TimeZoneInfo info = Find(zone);
        while (true)
        {
            (bool night, long until) = Phase(from, info);
            if (!night)
            {
                if (from + time <= until)
                {
                    return from + time;
                }

                time -= until - from;
            }

            from = until;
        }
    }

    // Kent deze server een bewaarde zone niet, dan speelt de groep door in de standaardzone.
    private static TimeZoneInfo Find(string zone) =>
        TimeZoneInfo.TryFindSystemTimeZoneById(zone, out TimeZoneInfo? info) ? info : TimeZoneInfo.FindSystemTimeZoneById(DefaultZone);

    private static long TimeOfDay(long at, TimeZoneInfo zone) =>
        (at + (long)zone.GetUtcOffset(DateTimeOffset.FromUnixTimeMilliseconds(at)).TotalMilliseconds) % Rules.Day;

    private static (bool Night, long Until) Phase(long at, TimeZoneInfo zone)
    {
        long time = TimeOfDay(at, zone);
        const long from = Rules.DayStart * Rules.Hour, to = Rules.DayEnd * Rules.Hour;
        if (time >= from && time < to)
        {
            return (false, at + to - time);
        }

        long morning = at + (time < from ? from - time : Rules.Day - time + from);
        return (true, morning + from - TimeOfDay(morning, zone)); // de klok kan die nacht een uur zijn verzet
    }
}
