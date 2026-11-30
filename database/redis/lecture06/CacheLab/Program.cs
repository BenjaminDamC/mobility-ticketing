using System.Diagnostics;
using System.Text.Json;
using StackExchange.Redis;

// CacheLab — Redis cache-aside over the MongoDB journey search (W41).
//
//   dotnet run --project database/redis/lecture06/CacheLab

var options = ConfigurationOptions.Parse("127.0.0.1:6379");
options.AbortOnConnectFail = false;
options.ConnectTimeout = 500;
options.AsyncTimeout = 500;
options.ConnectRetry = 1;
using var redis = await ConnectionMultiplexer.ConnectAsync(options);
var cache = redis.GetDatabase();

var source = new MongoJourneySearch();
// Configurable TTL (default 20s; the cancellation test uses CACHE_EXPIRY_SECONDS=300).
var expiry = TimeSpan.FromSeconds(
    int.TryParse(Environment.GetEnvironmentVariable("CACHE_EXPIRY_SECONDS"), out var secs) ? secs : 20);
var search = new CachedJourneySearch(source, cache, expiry);
Console.WriteLine($"expiry={expiry.TotalSeconds}s\n");

var morning = new SearchRequest("CPH", "STOP-NORREPORT", "STOP-AIRPORT",
    DateTimeOffset.Parse("2026-10-02T06:00:00Z"), DateTimeOffset.Parse("2026-10-02T07:00:00Z"));
var evening = new SearchRequest("CPH", "STOP-NORREPORT", "STOP-AIRPORT",
    DateTimeOffset.Parse("2026-10-02T18:00:00Z"), DateTimeOffset.Parse("2026-10-02T19:00:00Z"));

async Task Run(string label, SearchRequest q)
{
    var key = CachedJourneySearch.BuildKey(q);
    var sw = Stopwatch.StartNew();
    var (items, src) = await search.Search(q);
    sw.Stop();
    Console.WriteLine($"{label}: source={src}, mongoCalls={source.Calls}, elapsedMs={sw.ElapsedMilliseconds}");
    Console.WriteLine($"  key={key}");
    Console.WriteLine($"  trips=[{string.Join(",", items.Select(i => i.TripId))}]");
}

// ---------------------------------------------------------------------------
// 0. Key function checks
// ---------------------------------------------------------------------------
Console.WriteLine("=== key function ===");
var eveningKey = CachedJourneySearch.BuildKey(evening);
var morningKey = CachedJourneySearch.BuildKey(morning);
var reversed = CachedJourneySearch.BuildKey(new SearchRequest("CPH", "STOP-AIRPORT", "STOP-NORREPORT", morning.Start, morning.End));
var plusTwo = CachedJourneySearch.BuildKey(new SearchRequest("CPH", "STOP-NORREPORT", "STOP-AIRPORT",
    DateTimeOffset.Parse("2026-10-02T08:00:00+02:00"), DateTimeOffset.Parse("2026-10-02T09:00:00+02:00")));
Console.WriteLine($"morning == evening : {morningKey == eveningKey} (expect false)");
Console.WriteLine($"morning == reversed: {morningKey == reversed} (expect false)");
Console.WriteLine($"06:00Z == 08:00+02:00 : {morningKey == plusTwo} (expect true)\n");

// ---------------------------------------------------------------------------
// 1. Repeat a search (miss then hit) — cache state is driven by redis-cli,
//    so the program observes whatever is currently in Redis.
// ---------------------------------------------------------------------------
Console.WriteLine("=== repeat a search ===");
await Run("morning #1", morning);
await Run("morning #2", morning);

// ---------------------------------------------------------------------------
// 2. Empty result is cached too
// ---------------------------------------------------------------------------
Console.WriteLine("\n=== empty result ===");
await Run("evening #1", evening);
await Run("evening #2", evening);

// ---------------------------------------------------------------------------
// 3. Ten concurrent requests for the same journey
// ---------------------------------------------------------------------------
Console.WriteLine("\n=== 10 concurrent requests ===");
var concurrentKey = CachedJourneySearch.BuildKey(morning);
await cache.KeyDeleteAsync(concurrentKey);
var before = source.Calls;
await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => search.Search(morning)));
Console.WriteLine($"first batch MongoDB calls: {source.Calls - before}");

var before2 = source.Calls;
await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => search.Search(morning)));
Console.WriteLine($"second batch MongoDB calls: {source.Calls - before2}");
Console.WriteLine("(first batch >1: concurrent misses race to MongoDB; second batch =0: all cached)");

Console.WriteLine("\nDone. See docs/evidence/lecture06/README.md for the full test observations.");
