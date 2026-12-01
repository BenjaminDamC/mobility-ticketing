using Microsoft.EntityFrameworkCore;

namespace MobilityTicketing.Lecture07.Data;

// Persistent published dispatch plan. The displayed rows are stored as a JSON
// document (one row per snapshot, one read to fetch), separate from the source
// routes/trips tables so later changes to those do not touch a published plan.
public class Snapshot
{
    public string Id { get; set; } = "";
    public DateTime FromUtc { get; set; }
    public DateTime ToUtc { get; set; }
    public DateTime PublishedAtUtc { get; set; }
    public string RoutesJson { get; set; } = "[]";
}

public partial class LectureDbContext
{
    public DbSet<Snapshot> Snapshots => Set<Snapshot>();

    partial void ConfigureReadModels(ModelBuilder b)
    {
        b.Entity<Snapshot>(e =>
        {
            e.ToTable("snapshots");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.FromUtc).HasColumnName("from_utc");
            e.Property(x => x.ToUtc).HasColumnName("to_utc");
            e.Property(x => x.PublishedAtUtc).HasColumnName("published_at_utc");
            e.Property(x => x.RoutesJson).HasColumnName("routes").HasColumnType("jsonb");
        });
    }
}
