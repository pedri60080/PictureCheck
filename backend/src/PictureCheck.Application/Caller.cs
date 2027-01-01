namespace PictureCheck.Application;

/// <summary>Wie het verzoek doet, zoals de API het uit de headers haalt.</summary>
public sealed class Caller
{
    /// <summary>De hash van het geheime token van dit toestel, of null als er geen geldig token is.</summary>
    public string? DeviceHash { get; set; }

    public string Language { get; set; } = Texts.DefaultLanguage;

    public string? Zone { get; set; }

    public string IpAddress { get; set; } = "";
}
