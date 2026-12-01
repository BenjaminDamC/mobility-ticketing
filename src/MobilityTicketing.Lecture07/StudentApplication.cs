using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MobilityTicketing.Lecture07.Contracts;
using MobilityTicketing.Lecture07.Data;
using MobilityTicketing.Lecture07.Diagnostics;

namespace MobilityTicketing.Lecture07;

public sealed class StudentApplication(string connection, TimeProvider? clock = null,
    ApplicationHooks? hooks = null, RunMeasurement? measurement = null) : ILectureApplication
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string Connection { get; } = connection;
    public TimeProvider Clock { get; } = clock ?? TimeProvider.System;
    public ApplicationHooks Hooks { get; } = hooks ?? new();
    public RunMeasurement Measurement { get; } = measurement ?? new();
    public LectureDbContext CreateContext() => LectureDbContext.Create(Connection, measurement: Measurement);

    // PostgreSQL stores timestamps to microsecond precision; round the receipt /
    // publication time down to a whole microsecond so a retry reads back exactly
    // the value first returned.
    private static DateTime ToMicrosecond(DateTime utc) => new(utc.Ticks - utc.Ticks % 10, DateTimeKind.Utc);

    // -- Live board (query) ---------------------------------------------------

    public async Task<List<RouteOverviewDto>> ReadOverviewAsync(TimeWindow window, CancellationToken ct = default)
    {
        window.Validate();
        await using var db = CreateContext();
        var from = window.FromUtc;
        var to = window.ToUtc;

        // One projected query: every route (LEFT JOIN semantics via the collection
        // navigation), with the Scheduled count and earliest departure pushed down
        // into scalar subqueries — no Route/Trip entities are materialized.
        return await db.Routes
            .AsNoTracking()
            .OrderBy(r => r.Id)
            .Select(r => new RouteOverviewDto(
                r.Id,
                r.Name,
                r.Trips.Count(t => t.Status == "Scheduled" && t.DepartureUtc >= from && t.DepartureUtc < to),
                r.Trips.Where(t => t.Status == "Scheduled" && t.DepartureUtc >= from && t.DepartureUtc < to)
                       .Select(t => (DateTime?)t.DepartureUtc)
                       .Min()))
            .ToListAsync(ct);
    }

    // -- Commands -------------------------------------------------------------

    public async Task<CancelResult> CancelTripAsync(string tripId, CancellationToken ct = default)
    {
        DatabaseSession.RequireText(tripId, "tripId");
        return await DatabaseSession.WriteAsync(Connection, $"cancel:{tripId}", async db =>
        {
            var trip = await DatabaseSession.LockTripAsync(db, tripId, ct);
            if (trip is null) return CancelResult.NotFound;
            if (trip.Status == "Cancelled") return CancelResult.AlreadyCancelled;
            trip.Status = "Cancelled";
            return CancelResult.Cancelled;
        }, ct);
    }

    public async Task<RenameResult> RenameRouteAsync(string routeId, string name, CancellationToken ct = default)
    {
        DatabaseSession.RequireText(routeId, "routeId");
        var trimmed = name?.Trim() ?? "";
        DatabaseSession.RequireText(trimmed, "name");
        return await DatabaseSession.WriteAsync(Connection, $"rename:{routeId}", async db =>
        {
            var route = await db.Routes.FirstOrDefaultAsync(r => r.Id == routeId, ct);
            if (route is null) return RenameResult.NotFound;
            route.Name = trimmed;
            return RenameResult.Renamed;
        }, ct);
    }

    public async Task<BookingResult> BookTripAsync(string tripId, string requestId, CancellationToken ct = default)
    {
        DatabaseSession.RequireText(tripId, "tripId");
        DatabaseSession.RequireText(requestId, "requestId");
        return await DatabaseSession.WriteAsync(Connection, $"book:{tripId}", async db =>
        {
            var trip = await DatabaseSession.LockTripAsync(db, tripId, ct);
            if (trip is null) return new BookingResult(BookingStatus.NotFound);

            // Idempotency first: retrying an existing request returns its original
            // receipt, even if the trip was cancelled in the meantime.
            var existing = await db.Bookings.FirstOrDefaultAsync(b => b.RequestId == requestId, ct);
            if (existing is not null)
            {
                return existing.TripId == tripId
                    ? new BookingResult(BookingStatus.AlreadyBooked,
                        new BookingReceipt(existing.RequestId, existing.TripId, existing.BookedAtUtc))
                    : new BookingResult(BookingStatus.RequestConflict);
            }

            // A new request still needs a scheduled trip.
            if (trip.Status == "Cancelled") return new BookingResult(BookingStatus.Cancelled);

            var bookedAt = ToMicrosecond(Clock.GetUtcNow().UtcDateTime);
            db.Bookings.Add(new Booking { RequestId = requestId, TripId = tripId, BookedAtUtc = bookedAt });
            return new BookingResult(BookingStatus.Booked, new BookingReceipt(requestId, tripId, bookedAt));
        }, ct);
    }

    // -- Published plans (snapshot read model) --------------------------------

    public async Task<PublishResult> PublishSnapshotAsync(string snapshotId, TimeWindow window, CancellationToken ct = default)
    {
        DatabaseSession.RequireText(snapshotId, "snapshotId");
        window.Validate();

        // Capture the displayed values and publication time before the write; the
        // write transaction then only checks for conflicts and inserts the row.
        var rows = await ReadOverviewAsync(window, ct);
        var publishedAt = ToMicrosecond(Clock.GetUtcNow().UtcDateTime);
        var routesJson = JsonSerializer.Serialize(rows, Json);

        return await DatabaseSession.WriteAsync(Connection, $"publish:{snapshotId}", async db =>
        {
            var existing = await db.Snapshots.FirstOrDefaultAsync(s => s.Id == snapshotId, ct);
            if (existing is not null)
            {
                var existingWindow = new TimeWindow(existing.FromUtc, existing.ToUtc);
                return existingWindow == window
                    ? PublishResult.AlreadyPublished
                    : throw new SnapshotConflictException(snapshotId);
            }
            db.Snapshots.Add(new Snapshot
            {
                Id = snapshotId,
                FromUtc = window.FromUtc,
                ToUtc = window.ToUtc,
                PublishedAtUtc = publishedAt,
                RoutesJson = routesJson,
            });
            return PublishResult.Published;
        }, ct, beforeCommit: Hooks.BeforePublishCommit);
    }

    public async Task<PublishedSnapshot> ReadSnapshotAsync(string snapshotId, CancellationToken ct = default)
    {
        DatabaseSession.RequireText(snapshotId, "snapshotId");
        await using var db = CreateContext();
        var saved = await db.Snapshots.AsNoTracking().FirstOrDefaultAsync(s => s.Id == snapshotId, ct);
        if (saved is null) throw new SnapshotNotFoundException(snapshotId);
        var routes = JsonSerializer.Deserialize<List<RouteOverviewDto>>(saved.RoutesJson, Json) ?? new();
        return new PublishedSnapshot(saved.Id, new TimeWindow(saved.FromUtc, saved.ToUtc), saved.PublishedAtUtc, routes);
    }
}
