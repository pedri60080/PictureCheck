namespace PictureCheck.Domain;

// De tabellen heten in de database zoals in Application/Data/Schema.cs. Momenten zijn Unix-milliseconden.

public static class PlayerStatus
{
    public const string Active = "active";
    public const string Pending = "pending";
    public const string Removed = "removed";
    public const string Left = "left";
}

public static class WordStatus
{
    public const string Open = "open";
    public const string Won = "won";
    public const string Fake = "fake";
    public const string Refused = "refused";
    public const string Expired = "expired";
}

public static class PhotoStatus
{
    public const string Pending = "pending";
    public const string Held = "held"; // de maker wacht nog: bewaard, maar nog niet ingestuurd
    public const string Approved = "approved";
    public const string Rejected = "rejected";
    public const string Fake = "fake";
    public const string Late = "late";
    public const string Gone = "gone";
}

public sealed class Group
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public bool IsPublic { get; init; }
    /// <summary>De code in de uitnodigingslink; wie hem heeft, doet zonder akkoord mee.</summary>
    public string? Invite { get; init; }
    /// <summary>Is de link vernieuwd, dan werkt een link zonder (juiste) code niet meer.</summary>
    public bool LinkReset { get; init; }
    public required string HostId { get; init; }
    public required string PickerId { get; init; }
    public long PickerSince { get; init; }
    public long Created { get; init; }
    public long Active { get; init; }
    public required string Zone { get; set; }
    public int Game { get; init; } = 1;
    public bool PickerOpen { get; init; } // gemeld dat iedereen mag kiezen
    public string? ChampionId { get; init; }
    public int? ChampionScore { get; init; }
}

public sealed class Player
{
    public required string Id { get; init; }
    public required string GroupId { get; init; }
    public required string Name { get; init; }

    /// <summary>De hash van het toestel, of "account:&lt;id&gt;" voor wie is ingelogd.</summary>
    public required string TokenHash { get; init; }
    public required string Status { get; init; }
    public int Score { get; init; }
    public string? Push { get; init; }
    public long Joined { get; init; }
    /// <summary>Wanneer hij de groep voor het laatst open had, op een paar minuten na.</summary>
    public long Seen { get; init; }
    public int Wins { get; init; }
    public long RowId { get; init; }
}

/// <summary>Een onderwerp. In de database en de API heet het nog "word".</summary>
public sealed class Word
{
    public required string Id { get; init; }
    public required string GroupId { get; init; }
    public required string Text { get; init; }
    public required string ChosenBy { get; init; }
    public long Created { get; init; }
    public long Expires { get; init; }
    public required string Status { get; init; }
    public string? WinnerId { get; init; }
    public int? Points { get; init; }
    public int Game { get; init; }
    public long RowId { get; init; }
}

public sealed class Photo
{
    public required string Id { get; init; }
    public required string GroupId { get; init; }
    public required string WordId { get; init; }
    public required string PlayerId { get; init; }
    public long Created { get; init; }
    public long? ReviewAt { get; init; }
    public required string Status { get; init; }
    public long RowId { get; init; }
}

public sealed class Vote
{
    public required string PhotoId { get; init; }
    public required string PlayerId { get; init; }
    public bool Up { get; init; }
}

public sealed class Report
{
    public required string PhotoId { get; init; }
    public required string PlayerId { get; init; }
}

public sealed class Refusal
{
    public required string WordId { get; init; }
    public required string PlayerId { get; init; }
    public long Created { get; init; }
    public bool Withdrawn { get; init; } // blijft bewaard, want de wachttijd loopt door
}

/// <summary>Wat een onderwerp de kiezer opleverde (of kostte).</summary>
public sealed class ChooserPoints
{
    public required string WordId { get; init; }
    public int Points { get; init; }
}

/// <summary>Wanneer een foto is goedgekeurd, afgekeurd of fake bleek, voor de plek in de chat.</summary>
public sealed class Verdict
{
    public required string PhotoId { get; init; }
    public long At { get; init; }
}

/// <summary>Een tik op "verstuur code", voor Beheer. Result: refused, failed, sent of used.</summary>
public sealed class CodeRequest
{
    public required string Id { get; init; }
    public required string Email { get; init; }
    public long At { get; init; }
    public required string Result { get; init; }

    /// <summary>De versie van de schermen op het toestel, als dat die meestuurt.</summary>
    public string? Version { get; init; }
}

public sealed class Comment
{
    public required string Id { get; init; }
    public required string GroupId { get; init; }
    public required string WordId { get; init; }
    public required string PlayerId { get; init; }
    public required string Text { get; init; }
    public long Created { get; init; }

    /// <summary>Wie de reactie heeft verwijderd. De regel blijft staan, de tekst is dan gewist.</summary>
    public string? DeletedBy { get; init; }

    public long RowId { get; init; }
}

/// <summary>De weergavenaam van een speler. Owner is dezelfde als Player.TokenHash.</summary>
public sealed class DisplayName
{
    public required string Owner { get; init; }
    public required string Name { get; init; }
}

public sealed class Account
{
    public required string Id { get; init; }
    public required string Email { get; init; }
    public long Created { get; init; }
}

public sealed class AccountPassword
{
    public required string AccountId { get; init; }
    public required string Hash { get; init; }
}

public sealed class Session
{
    public required string TokenHash { get; init; }
    public required string AccountId { get; init; }
    public long Created { get; init; }
}

public sealed class LoginCode
{
    public required string Email { get; init; }
    public required string TokenHash { get; init; }
    public required string CodeHash { get; init; }
    public long Sent { get; init; }
    public int Tries { get; init; }
}

/// <summary>Een melding die wacht tot de nachtrust voorbij is. Een nieuwe vervangt de vorige met dezelfde tag.</summary>
public sealed class OutboxMessage
{
    public required string PlayerId { get; init; }
    public required string Tag { get; init; }
    public required string GroupId { get; init; }
    public required string Key { get; init; }
    public required string Params { get; init; }
}
