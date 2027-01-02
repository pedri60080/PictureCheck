namespace PictureCheck.Application;

public sealed class GameOptions
{
    /// <summary>Feature flag voor de testfase: uit laat ook bestaande foto's toe.</summary>
    public bool CameraRequired { get; init; } = true;

    public string? TurnstileSiteKey { get; init; }

    public string? TurnstileSecret { get; init; }

    /// <summary>Ondertekensleutel (whsec_…) van de webhook van Resend; zonder sleutel bestaat die ingang niet.</summary>
    public string? MailWebhookSecret { get; init; }

    public string PushContact { get; init; } = "mailto:beheer@example.com";

    public bool TurnstileEnabled => !string.IsNullOrEmpty(TurnstileSiteKey) && !string.IsNullOrEmpty(TurnstileSecret);
}
