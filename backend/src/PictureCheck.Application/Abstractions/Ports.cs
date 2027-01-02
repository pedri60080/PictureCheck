using System.Text.Json.Nodes;

namespace PictureCheck.Application.Abstractions;

public interface IPhotoStore
{
    Task SaveAsync(string id, byte[] bytes);

    /// <summary>De JPEG, of null als hij er niet (meer) is.</summary>
    Task<byte[]?> ReadAsync(string id);

    void Delete(IEnumerable<string> ids);
}

public interface IMailSender
{
    /// <summary>Zonder mailserver staat inloggen met e-mail uit.</summary>
    bool Enabled { get; }

    Task SendAsync(string to, string subject, string text);
}

public sealed record VapidKeys(string PublicKey, JsonObject PrivateJwk);

public interface IPushSender
{
    VapidKeys CreateKeys();

    /// <summary>Alleen bekende pushdiensten, zodat niemand de server naar een willekeurig adres kan laten verzenden.</summary>
    bool IsValid(JsonObject subscription);

    /// <summary>Geeft de HTTP-status van de pushdienst terug.</summary>
    Task<int> SendAsync(JsonObject subscription, string payload, VapidKeys keys, string contact);
}

public interface IAdminList
{
    Task<bool> HasAsync(string email);
}

public interface IWebhookKey
{
    Task<byte[]?> ReadAsync();
}
