namespace PictureCheck.Application;

/// <summary>Wie het verzoek doet, zoals de API het uit de headers haalt.</summary>
public sealed class Caller
{
    /// <summary>De hash van het geheime token van dit toestel, of null als er geen geldig token is.</summary>
    public string? DeviceHash { get; set; }

    public string Language { get; set; } = Texts.DefaultLanguage;

    public string? Zone { get; set; }

    /// <summary>De versie van de schermen op het toestel, of null.</summary>
    public string? AppVersion { get; set; }

    public string IpAddress { get; set; } = "";

    /// <summary>Het verzoek kwam niet via het openbare adres (Cloudflare) binnen, maar van het eigen netwerk.</summary>
    public bool AtHome { get; set; }
}
