using PictureCheck.Application.Abstractions;

namespace PictureCheck.Infrastructure;

/// <summary>Foto's als losse bestanden: &lt;id&gt;.jpg.</summary>
public sealed class PhotoFiles : IPhotoStore
{
    private readonly string folder;

    public PhotoFiles(string folder)
    {
        this.folder = folder;
        Directory.CreateDirectory(folder);
    }

    public async Task SaveAsync(string id, byte[] bytes)
    {
        string path = PathOf(id);
        await File.WriteAllBytesAsync($"{path}.tmp", bytes);
        File.Move($"{path}.tmp", path, overwrite: true);
    }

    public async Task<byte[]?> ReadAsync(string id)
    {
        try
        {
            return await File.ReadAllBytesAsync(PathOf(id));
        }
        catch (FileNotFoundException)
        {
            return null;
        }
    }

    public void Delete(IEnumerable<string> ids)
    {
        foreach (string id in ids)
        {
            File.Delete(PathOf(id));
        }
    }

    private string PathOf(string id) => Guid.TryParseExact(id, "D", out Guid valid) ? Path.Combine(folder, $"{valid:D}.jpg") : throw new ArgumentException("Ongeldig foto-id", nameof(id));
}
