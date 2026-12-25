namespace PassGen.Web.Services;

/// <summary>Связывает результат асинхронного копирования с версией пароля.</summary>
public sealed class PasswordCopyState
{
    private long _version;
    public bool IsCopied { get; private set; }

    public void PasswordChanged()
    {
        _version++;
        ClearIndicator();
    }

    public void ClearIndicator() => IsCopied = false;

    // null означает, что запрос уже заменён другим или пароль изменился.
    public async Task<bool?> CopyAsync(Func<Task<bool>> copy, bool isCurrent = true)
    {
        long version = ++_version;
        ClearIndicator();
        bool success = await copy();
        if (version != _version) return null;
        IsCopied = success && isCurrent;
        return success;
    }
}
