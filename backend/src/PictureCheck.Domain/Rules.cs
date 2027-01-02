namespace PictureCheck.Domain;

/// <summary>Alle spelregels op één plek: pas hier de getallen aan. Tijden zijn in milliseconden.</summary>
public static class Rules
{
    public const long Minute = 60_000;
    public const long Hour = 60 * Minute;
    public const long Day = 24 * Hour;

    // De speeldag, in hele uren. Daarbuiten is het nachtrust: de klok staat stil en er gaan geen meldingen uit.
    public const int DayStart = 7;
    public const int DayEnd = 23;

    // Deze tijden zijn speeltijd: de nacht telt niet mee. Een onderwerp duurt zo precies een etmaal.
    public const long WordLifetime = 16 * Hour;
    public const long AutoApproveAfter = 2 * Hour;
    public const long PickTimeout = Hour; // daarna mag iedereen het onderwerp kiezen
    public const long RefuseWindow = 8 * Hour; // zo lang kun je een onderwerp afkeuren
    public const long VoterIdle = Day; // wie zo lang niet keek, is inactief en telt niet mee voor het aantal stemmen
    public const long SeenStep = 5 * Minute; // zo precies houden we bij wanneer iemand keek
    public const long RefuseWait = 2 * Hour; // zo lang kan wie afkeurt geen foto insturen

    public const int Goal = 100; // wie dit als eerste heeft, wint het spel
    public const int MaxAttempts = 3; // afgekeurde foto's per speler per onderwerp
    public const long EmptyGroupLifetime = 2 * Day;
    public const long IdleGroupLifetime = 90 * Day;
    public const long PhotoLifetime = 30 * Day;

    // Inloggen met een code per e-mail.
    public const long CodeLifetime = 10 * Minute;
    public const int CodeTries = 5;
    public const long CodeWait = Minute; // zo lang tussen twee codes
    public const long CodeRequestLifetime = 7 * Day; // zo lang ziet de beheerder wie een code aanvroeg
    public const int CodeRequestsKept = 500;

    public const int MaxPlayers = 30;
    public const int MaxRequests = 20;
    public const int MaxPhotoBytes = 800_000;
    public const int MaxName = 20; // tekens
    public const int MaxComment = 300; // tekens

    // Per dag.
    public const int CreatePerIp = 3;
    public const int CreateGlobal = 200;
    public const int JoinPerIp = 20;
    public const int PhotosPerPlayer = 60;
    public const int CommentsPerPlayer = 200;
    public const int MinPassword = 8; // tekens
    public const int MaxPassword = 200;
    public const int PasswordPerIp = 50; // pogingen per dag
    public const int PasswordPerAddress = 30;
    public const int MailPerIp = 20;
    public const int MailPerAddress = 10;
    public const int MailGlobal = 90; // gratis bij Resend: 100 mails per dag

    // Strafpunten voor een fake: wat de foto waard was, binnen deze grenzen. Een score komt nooit onder 0.
    public const int MinPenalty = 10;
    public const int MaxPenalty = 25;

    public const int TooHardPenalty = 10; // voor de kiezer als niemand het haalt
    public const int RefusedPenalty = 3; // voor de kiezer van een afgekeurd onderwerp
    public const int RejectedPenalty = 3; // voor de maker van een afgekeurde foto

    // Hoe langer een onderwerp openstaat, hoe moeilijker het blijkbaar is en hoe meer het oplevert.
    private static readonly (long From, int Points)[] Steps =
    [
        (0, 1), (15 * Minute, 2), (30 * Minute, 3), (45 * Minute, 4), (Hour, 6), (2 * Hour, 10), (3 * Hour, 15),
        (4 * Hour, 20), (6 * Hour, 26), (8 * Hour, 33), (11 * Hour, 41), (13 * Hour, 50),
    ];

    public static int PointsFor(long elapsed) => Steps.LastOrDefault(step => elapsed >= step.From, Steps[0]).Points;

    /// <summary>Wanneer de punten weer stijgen en naar hoeveel, of null op het maximum.</summary>
    public static (long After, int Points)? NextPoints(long elapsed)
    {
        foreach ((long from, int points) in Steps)
        {
            if (from > elapsed)
            {
                return (from, points);
            }
        }

        return null;
    }

    public static int PenaltyFor(int points) => Math.Clamp(points, MinPenalty, MaxPenalty);

    /// <summary>Wie het onderwerp koos, krijgt de helft als iemand het haalt, naar boven afgerond.</summary>
    public static int BonusFor(int points) => (points + 1) / 2;

    /// <summary>Zoveel meldingen maken een foto fake: een derde van de andere spelers, maar minstens 2.
    /// Met één andere speler is 1 genoeg, anders zou dat daar nooit werken.</summary>
    public static int ReportsNeeded(int others) => Math.Max(1, Math.Min(others, Math.Max(2, (others + 2) / 3)));

    /// <summary>Zoveel stemmen keuren een onderwerp af: de helft van alle spelers, maar minstens 2. others = iedereen behalve de kiezer.</summary>
    public static int RefusalsNeeded(int others) => Math.Max(1, Math.Min(others, Math.Max(2, (others + 1) / 2)));

    /// <summary>Zoveel duimen beslissen over een foto: een kwart van alle spelers. voters = iedereen behalve de fotograaf.</summary>
    public static int VotesNeeded(int voters) => (voters + 4) / 4;

    /// <summary>Het oordeel over een foto, of null als er nog niets beslist is. age is speeltijd sinds het begin van de beoordeling.</summary>
    public static string? Verdict(int up, int down, int voters, long age)
    {
        int needed = VotesNeeded(voters);
        if (up >= needed && up > down)
        {
            return PhotoStatus.Approved;
        }

        if (down >= needed && down > up)
        {
            return PhotoStatus.Rejected;
        }

        return age < AutoApproveAfter ? null : down > up ? PhotoStatus.Rejected : PhotoStatus.Approved;
    }
}
