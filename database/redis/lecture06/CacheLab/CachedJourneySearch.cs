using System.Globalization;
using System.Text.Json;
using StackExchange.Redis;

/// <summary>Cache entry stored in Redis under the search key.</summary>
public record CacheEntry(int SchemaVersion, DateTimeOffset CachedAtUtc, List<Journey> Items);

/// <summary>
/// Cache-aside wrapper around <see cref="MongoJourneySearch"/>. On each search it
/// checks Redis first and only calls MongoDB on a miss (or an invalid/unreadable
/// entry). An empty result is cached too — it is a valid answer.
/// </summary>
public sealed class CachedJourneySearch
{
    private readonly MongoJourneySearch _source;
    private readonly IDatabase _cache;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    public CachedJourneySearch(MongoJourneySearch source, IDatabase cache, TimeSpan? expiry = null)
    {
        _source = source;
        _cache = cache;
        Expiry = expiry ?? TimeSpan.FromSeconds(20);
    }

    /// <summary>Configurable TTL (the cancellation test uses five minutes).</summary>
    public TimeSpan Expiry { get; set; }

    // -- key building ---------------------------------------------------------

    public static string BuildKey(SearchRequest q)
    {
        if (string.IsNullOrEmpty(q.CityId) ||
            string.IsNullOrEmpty(q.FromStopId) ||
            string.IsNullOrEmpty(q.ToStopId))
            throw new ArgumentException("cityId, fromStopId and toStopId are required");
        if (q.End <= q.Start)
            throw new ArgumentException("end time must be after start time");

        return $"search:LAB06:v2:{Part(q.CityId)}:{Part(q.FromStopId)}:{Part(q.ToStopId)}:{Instant(q.Start)}:{Instant(q.End)}";
    }

    private static string Part(string value) => Uri.EscapeDataString(value);

    private static string Instant(DateTimeOffset value) =>
        value.UtcDateTime.ToString("O", CultureInfo.InvariantCulture);

    // -- the cached search ----------------------------------------------------

    public async Task<(List<Journey> Items, string Source)> Search(SearchRequest q)
    {
        var key = BuildKey(q); // throws on invalid input

        // 1. read the cache (a read failure is not fatal — fall back to MongoDB)
        RedisValue cached;
        try
        {
            cached = await _cache.StringGetAsync(key);
        }
        catch (Exception)
        {
            Console.WriteLine("cache unavailable");
            return (await _source.Fetch(q), "mongodb (cache unavailable)");
        }

        if (!cached.IsNullOrEmpty)
        {
            if (TryParse(cached!, out var entry))
            {
                Console.WriteLine("hit");
                return (entry.Items, "redis");
            }
            Console.WriteLine("invalid");
        }
        else
        {
            Console.WriteLine("miss");
        }

        // 2. fetch from MongoDB (a failure here must be reported, not hidden)
        List<Journey> items;
        try
        {
            items = await _source.Fetch(q);
        }
        catch (Exception ex)
        {
            Console.WriteLine($"search error: {ex.Message}");
            throw;
        }

        // 3. write the cache (a write failure still returns the result)
        var entryToStore = new CacheEntry(2, DateTimeOffset.UtcNow, items);
        var json = JsonSerializer.Serialize(entryToStore, _json);
        try
        {
            await _cache.StringSetAsync(key, json, Expiry);
        }
        catch (Exception)
        {
            Console.WriteLine("cache write failed (result still returned)");
        }

        return (items, "mongodb");
    }

    private bool TryParse(RedisValue cached, out CacheEntry entry)
    {
        entry = null!;
        try
        {
            var parsed = JsonSerializer.Deserialize<CacheEntry>(cached!, _json);
            if (parsed is null || parsed.SchemaVersion != 2 || parsed.Items is null)
                return false; // wrong schema version / missing items -> invalid
            entry = parsed;
            return true;
        }
        catch (Exception)
        {
            return false; // not readable JSON -> invalid
        }
    }
}
