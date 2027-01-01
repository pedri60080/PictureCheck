namespace PictureCheck.Domain;

/// <summary>A refusal with a text for the player: error.&lt;key&gt; in Application/Texts.</summary>
public sealed class GameException(int status, string key, Dictionary<string, object?>? values = null) : Exception(key)
{
    public int Status { get; } = status;

    public string Key { get; } = key;

    public Dictionary<string, object?>? Values { get; } = values;
}
