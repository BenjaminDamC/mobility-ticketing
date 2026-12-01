using MobilityTicketing.Lecture07.Contracts;
using Xunit;

namespace MobilityTicketing.Lecture07.Tests;

[Trait("Category", "Student")]
public class StudentTests : Fixture
{
    // 1. Concurrency: cancelling the same trip many times at once is idempotent —
    //    exactly one Cancelled, the rest AlreadyCancelled, one row update.
    [Fact]
    public async Task Concurrent_cancellation_is_idempotent()
    {
        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => App.CancelTripAsync("T102")));
        Assert.Equal(1, results.Count(r => r == CancelResult.Cancelled));
        Assert.Equal(7, results.Count(r => r == CancelResult.AlreadyCancelled));
    }

    // 2. A request id stays bound to its trip even after that trip is cancelled —
    //    reusing it for another trip is a conflict, never a silent new booking.
    [Fact]
    public async Task A_request_id_stays_bound_to_its_trip_after_cancellation()
    {
        await App.BookTripAsync("T102", "bound");
        await App.CancelTripAsync("T102");
        Assert.Equal(BookingStatus.RequestConflict, (await App.BookTripAsync("T201", "bound")).Status);
    }

    // 3. Renaming a route to its current name is a successful no-op, not an error.
    [Fact]
    public async Task Renaming_to_the_same_name_succeeds()
    {
        Assert.Equal(RenameResult.Renamed, await App.RenameRouteAsync("R1", "City Loop"));
        Assert.Equal(RenameResult.Renamed, await App.RenameRouteAsync("R1", "City Loop"));
    }

    // 4. A microsecond-precision window round-trips through a snapshot exactly —
    //    protects the timestamp precision contract across storage.
    [Fact]
    public async Task A_microsecond_window_survives_a_snapshot_exactly()
    {
        var window = new TimeWindow(Utc(6, 0).AddTicks(10), Utc(7, 0).AddTicks(20));
        Assert.Equal(PublishResult.Published, await App.PublishSnapshotAsync("precise", window));
        Assert.Equal(window, (await App.ReadSnapshotAsync("precise")).Window);
    }
}
